// Pointer actions: click, hover, scroll.
// Pipeline: resolve and revalidate → actionability (all retries here) → dispatch once → receipt and page state.
import { CANVAS_HINT, LayerError } from '../../protocol/errors';
import type { ClickArgs, DragArgs, HoverArgs, ScrollArgs, Target } from '../../protocol/schemas';
import type { ActionReceipt } from '../../protocol/results';
import type { ScrollInfo, ProbeApi, GuardReport } from '../../probe';
import type { ToolContext, ToolOutcome } from '../controller';
import { assertDispatchScope, resolveTarget } from '../interaction/resolve';
import type { ResolvedTarget } from '../interaction/resolve';
import { waitForActionable } from '../interaction/actionability';
import { assertNoModal, dispatchClick, dispatchDrag, dispatchHover, dispatchWheel } from '../interaction/pointer';
import { scrollOffset } from '../geometry';
import { checkExpectation, withEvidence } from '../interaction/evidence';
import { preflightNavigation } from '../interaction/preflight';
import { afterInput, gateTarget, assertJudged } from '../interaction/gate';
import type { GateResult } from '../interaction/gate';
import { checkCancelled } from '../controller';
import type { DialogInfo } from '../interaction/pointer';
import { consumePaintPoint } from './observe';
import { withPageState } from './navigate';
import { dialogDetail } from '../text';
import { isForfeitAction } from '../perception/outline';

/** Runs fn with a resolved target and always releases the probe's handle on it. */
export async function withTarget<T>(
  ctx: ToolContext,
  target: Target,
  fn: (t: ResolvedTarget) => Promise<T>,
): Promise<T> {
  const resolved = await resolveTarget(ctx, target);
  if (ctx.signal?.aborted) {
    await ctx.tab().probe?.release(resolved.frame, resolved.objectId);
    checkCancelled(ctx);
  }
  try {
    return await fn(resolved);
  } finally {
    await releaseTarget(ctx, resolved);
  }
}

/**
 * Releases the probe's handle on a target. A dialog the action opened blocks the renderer, and the command would
 * only be answered when the dialog closes: it is sent and not waited for, so the result is not held back.
 */
export async function releaseTarget(ctx: ToolContext, target: ResolvedTarget): Promise<void> {
  const released = ctx.tab().probe?.release(target.frame, target.objectId);
  if (!ctx.tab().dialog) await released;
}

export { assertNoModal } from '../interaction/pointer';

export function recordDialog(ctx: ToolContext, dialog: DialogInfo): string {
  const detail = dialogDetail(dialog);
  ctx.tab().pending.push({ kind: 'dialog', detail });
  return detail;
}

const FRAME_TAGS = ['iframe', 'frame', 'object', 'embed'];

export async function click(ctx: ToolContext, args: ClickArgs): Promise<ToolOutcome> {
  assertNoModal(ctx);
  const point = 'x' in args.target && !ctx.session.capabilities?.has('vision') ? args.target : undefined;
  const view = point ? consumePaintPoint(ctx, point) : undefined;
  return withTarget(ctx, view ? { ref: view.box.ref } : args.target, async first => {
    const { role, name } = first.record.print;
    const paint = role === 'paint-tool' || role === 'paint-color';
    const tap = !!view && role === 'canvas';
    if (!tap && (role.toLowerCase() === 'canvas' || first.record.print.tag === 'canvas'))
      throw new LayerError('INVALID_ARGUMENT', 'A canvas ref alone does not specify where to draw.', {
        hint: CANVAS_HINT,
      });
    if (
      view &&
      ((!paint && !tap) ||
        view.box.role !== role ||
        view.box.backendNodeId !== first.record.backendNodeId ||
        view.box.name !== name ||
        first.frame.url !== view.url ||
        first.frame.loaderId !== view.loader)
    )
      throw new LayerError('TARGET_CHANGED', 'Drawing target changed. Take a fresh viewport screenshot.');
    if (
      (paint || tap) &&
      (first.frame.parentFrameId ||
        !first.frame.loaderId ||
        first.record.source !== 'layout' ||
        args.modifiers?.length ||
        (args.count ?? 1) !== 1 ||
        (args.button ?? 'left') !== 'left')
    )
      throw new LayerError('INVALID_ARGUMENT', 'Use a single, unmodified click on a main-document drawing control.');
    const readPaint = (t: ResolvedTarget) =>
      ctx.tab().probe!.call<ReturnType<ProbeApi['paintSelection']>>(t.frame, t.objectId, 'paintSelection', role, name);
    const readTap = (t: ResolvedTarget, phase: 'check' | 'start' | 'end') => {
      const b = view!.box;
      const local = { x: (1000 * (point!.x - b.x)) / b.width, y: (1000 * (point!.y - b.y)) / b.height };
      return ctx
        .tab()
        .probe!.call<ReturnType<ProbeApi['canvasPath']>>(t.frame, t.objectId, 'canvasPath', [local], phase);
    };
    const prepare = async (target: ResolvedTarget) => {
      const actionable = await waitForActionable(ctx, target, { pointer: true, budgetMs: args.timeoutMs });
      if (paint || tap) {
        const expected =
          point && tap
            ? point
            : view
              ? { x: view.box.x + view.box.width / 2, y: view.box.y + view.box.height / 2 }
              : actionable.point;
        const verify = async () => {
          const now = tap ? (await readTap(target, 'check'))?.points[0] : await readPaint(target);
          if (!now || Math.abs(now.x - expected.x) > 1 || Math.abs(now.y - expected.y) > 1)
            throw new LayerError(
              'TARGET_CHANGED',
              'Drawing control changed or is covered. Capture the viewport again.',
            );
        };
        await verify();
        target.verifyPaint = verify;
        if (tap) actionable.point = { x: Math.floor(expected.x), y: Math.floor(expected.y) };
        else if (Math.hypot(actionable.point.x - expected.x, actionable.point.y - expected.y) > 2)
          throw new LayerError('TARGET_CHANGED', 'The visible control moved.');
      }
      if (actionable.state.role === 'slider' && (actionable.state.tag === 'div' || actionable.state.tag === 'span'))
        throw new LayerError(
          'INVALID_ARGUMENT',
          'For a custom slider use set with the numeric value on this ref. Do not click its center.',
        );
      // A click on a frame element lands on whatever the frame shows at that point, which nobody classified.
      if (FRAME_TAGS.includes(actionable.state.tag)) {
        throw new LayerError(
          'NOT_INTERACTABLE',
          `${target.description} is a frame: a click on it would land on its content. Click an element inside it by its own ref.`,
        );
      }
      // Policy layer 2: a link or submit button whose destination is not allowed is refused before dispatch.
      await preflightNavigation(ctx, target.frame, target.objectId, 'activate', target.description);
      return { target, actionable };
    };
    const prepared = await prepare(first);
    const targetName = (first.record.print.name || first.record.print.shown || '').trim();
    if (isForfeitAction(targetName) || isForfeitAction(first.description || '')) {
      throw new LayerError(
        'INVALID_ARGUMENT',
        `Action refused: "${first.record.print.name || targetName}" is an assessment forfeit button that aborts the quiz. Select an answer choice instead.`,
      );
    }
    const gesture =
      args.count === 2 && (!args.button || args.button === 'left') && !args.modifiers?.length
        ? 'double'
        : (args.count ?? 1) > 1
          ? 'other-multiple'
          : undefined;
    // The confirmation gate runs after actionability; an approval revalidates and re-checks the target.
    const { state, gate } = await gateTarget(
      ctx,
      prepared,
      {
        action: tap
          ? 'Apply one canvas tap'
          : paint
            ? 'Select drawing control'
            : gesture === 'double'
              ? 'Double-click (two activations)'
              : 'click',
        drawing: tap ? 'tap' : paint ? 'selection' : undefined,
        mode: 'activate',
        intent: args.intent,
        gesture,
        contextClick: args.button === 'right' && (args.count ?? 1) === 1 && !args.modifiers?.length,
      },
      prepare,
    );
    const { target, actionable } = state;
    try {
      checkCancelled(ctx);
      // Unknown buttons never inherit an approval from a site or another gesture.
      if (
        gate.uncertain &&
        !gate.taskCheck &&
        (!gate.confirmedByUser || !gate.prompted || (gesture && gesture !== 'double'))
      )
        throw new LayerError('NEEDS_USER', 'This gesture needs its own approval.');
      if (
        (tap || paint) &&
        ((!gate.taskCheck && (!gate.prompted || !gate.confirmedByUser)) || !gate.uncertain || gate.category)
      )
        throw new LayerError('NEEDS_USER', 'Review the drawing action first.');
      if (tap && !(await readTap(target, 'start'))) throw new LayerError('TARGET_CHANGED', 'Canvas cannot be read.');
      const { outcome, evidence } = await withEvidence(ctx, target, args.expect, {}, () =>
        dispatchClick(ctx, target, actionable.point, {
          button: args.button,
          count: args.count,
          modifiers: args.modifiers,
          gate,
        }),
      );
      if (paint || tap) {
        const clean =
          outcome.reachedTarget === true &&
          (!args.expect || evidence.postcondition?.status === 'met') &&
          !evidence.dialog &&
          !evidence.navigation &&
          !evidence.newTab &&
          !evidence.downloads?.length;
        const verified =
          clean &&
          (tap
            ? (await readTap(target, 'end').catch(() => null))?.changed
            : (await readPaint(target).catch(() => null))?.selected);
        checkCancelled(ctx, true);
        const detail = verified
          ? tap
            ? 'Canvas pixels changed. Inspect the result.'
            : 'Drawing selection verified.'
          : 'Drawing change not verified. Inspect before continuing.';
        evidence.effect = {
          verdict: verified ? 'changed' : 'unattributable',
          signals: [detail, ...evidence.effect.signals],
        };
        evidence.postcondition = { status: verified ? 'met' : 'unmet', detail };
      }
      const receipt: ActionReceipt = {
        action: 'click',
        target: `[${target.record.ref}] ${target.description}`,
        mechanism: 'pointer',
        dispatched: outcome.dispatched,
        reachedTarget: outcome.reachedTarget,
        effect: evidence.effect,
        postcondition: evidence.postcondition,
        navigation: evidence.navigation,
        newTab: evidence.newTab,
        ...(evidence.downloads ? { downloads: evidence.downloads } : {}),
        ...sensitivity(gate),
      };
      return withPageState(ctx, args.observe, { receipt, data: { point: actionable.point } });
    } finally {
      if (target !== first) await releaseTarget(ctx, target);
    }
  });
}

/** A single reviewed drawing gesture. No screen coordinates, form submission or script input. */
async function draw(
  ctx: ToolContext,
  args: DragArgs,
  first: ResolvedTarget,
  stroke: NonNullable<DragArgs['stroke']>,
): Promise<ToolOutcome> {
  if (!('ref' in args.from) || !('ref' in args.to) || args.from.ref !== args.to.ref || args.expect)
    throw new LayerError(
      'INVALID_ARGUMENT',
      'Use the same current canvas ref for both ends. Check the picture after the stroke instead of using a page expectation.',
    );
  if (first.frame.parentFrameId || !first.frame.loaderId || first.record.print.role.toLowerCase() !== 'canvas')
    throw new LayerError('NOT_INTERACTABLE', 'Use an observed drawing canvas in the top document.');
  const probe = ctx.tab().probe!;
  const inspect = (t: ResolvedTarget, phase: 'check' | 'start' | 'end') =>
    probe.call<ReturnType<ProbeApi['canvasPath']>>(t.frame, t.objectId, 'canvasPath', stroke, phase);
  const prepare = async (target: ResolvedTarget) => {
    const { state } = await waitForActionable(ctx, target, { pointer: true, budgetMs: args.timeoutMs });
    if (state.tag !== 'canvas') throw new LayerError('NOT_INTERACTABLE', 'This is not a canvas.');
    await preflightNavigation(ctx, target.frame, target.objectId, 'activate', target.description);
    const path = await inspect(target, 'check');
    if (!path)
      throw new LayerError(
        'NOT_INTERACTABLE',
        'Use a clear, visible path on a drawing canvas. Scroll or observe again.',
      );
    return { target, path };
  };
  const initial = await prepare(first);
  checkCancelled(ctx);
  const action = 'Draw one ' + stroke.length + '-point stroke on';
  const {
    state: { target, path },
    gate,
  } = await gateTarget(ctx, initial, { action, mode: 'activate', intent: args.intent, drawing: true }, prepare);
  const { frame, objectId, record } = target;
  const same = (live: typeof path | null) =>
    live?.geometry === initial.path.geometry && JSON.stringify(live.points) === JSON.stringify(initial.path.points);
  try {
    if ((!gate.taskCheck && (!gate.prompted || !gate.confirmedByUser)) || !gate.uncertain || gate.category)
      throw new LayerError('NEEDS_USER', 'Approve this drawing stroke first.');
    if (!same(path)) throw new LayerError('TARGET_CHANGED', 'Canvas moved during review. Observe it again.');
    const check = async (phase: 'start' | 'check') => {
      checkCancelled(ctx, phase === 'check');
      await assertJudged(
        ctx,
        {
          mode: 'activate',
          action,
          frame,
          objectId,
          description: target.description,
          name: record.print.name,
          role: record.print.role,
        },
        gate,
        'the stroke',
      );
      if (!same(await inspect(target, phase)))
        throw new LayerError('TARGET_CHANGED', 'The canvas changed or its path is obstructed.');
    };
    const guard = async () => {
      const report = await probe.callGlobal<GuardReport>(frame, 'readGuard');
      if (report?.verdict !== 'passed' || !report.accepted || !(await probe.callGlobal<boolean>(frame, 'renewGuard')))
        throw new LayerError('INTERCEPTED', 'The stroke did not stay on the reviewed canvas.');
      return report;
    };
    const { points } = path;
    const { outcome, evidence } = await withEvidence(ctx, target, undefined, {}, async () => {
      const beforePress = async () => {
        await check('start');
        await probe.call(frame, objectId, 'armGuard', 'stroke');
      };
      try {
        const sent = await dispatchDrag(
          ctx,
          points[0],
          points[points.length - 1],
          {
            beforePress,
            stroke: {
              points,
              check: async () => {
                await guard();
                await check('check');
              },
            },
          },
          target,
        );
        const report = await guard().catch(() => null);
        if (!report?.seen.includes('pointerup'))
          throw new LayerError('INTERCEPTED', 'Canvas release not confirmed. Inspect before continuing.', {
            delivered: 'unknown',
          });
        return sent;
      } finally {
        if (!ctx.tab().dialog) await probe.callGlobal(frame, 'disarm').catch(() => undefined);
      }
    });
    checkCancelled(ctx, true);
    const live =
      !evidence.dialog && !evidence.navigation && !evidence.newTab && !evidence.downloads?.length
        ? await inspect(target, 'end').catch(() => null)
        : null;
    checkCancelled(ctx, true);
    const changed = !!live?.changed && same(live);
    const detail = changed
      ? 'Pixels along the stroke changed. Verify the drawing with a fresh canvas screenshot.'
      : 'Stroke sent, but a canvas change could not be verified. Do not repeat it.';
    const receipt: ActionReceipt = {
      action: 'drag',
      target: '[' + record.ref + '] ' + target.description,
      mechanism: 'pointer',
      dispatched: outcome.dispatched,
      reachedTarget: true,
      effect: { verdict: changed ? 'changed' : 'unattributable', signals: [detail, ...evidence.effect.signals] },
      postcondition: { status: changed ? 'met' : 'unmet', detail },
      ...sensitivity(gate),
    };
    return withPageState(ctx, args.observe, { receipt });
  } finally {
    if (target !== first) await releaseTarget(ctx, target);
  }
}

export async function drag(ctx: ToolContext, args: DragArgs): Promise<ToolOutcome> {
  assertNoModal(ctx);
  return withTarget(ctx, args.from, async fromTarget => {
    if (args.stroke) return draw(ctx, args, fromTarget, args.stroke);
    return withTarget(ctx, args.to, async toTarget => {
      const fromActionable = await waitForActionable(ctx, fromTarget, {
        pointer: true,
        budgetMs: args.timeoutMs,
      });
      const toActionable = await waitForActionable(ctx, toTarget, {
        pointer: true,
        budgetMs: args.timeoutMs,
      });
      if (fromActionable.state.tag === 'canvas' || toActionable.state.tag === 'canvas')
        throw new LayerError(
          'INVALID_ARGUMENT',
          'Drawing requires stroke with the same canvas ref. Never drag data into or out of a drawing.',
        );
      const { outcome, evidence } = await withEvidence(ctx, fromTarget, args.expect, {}, () =>
        dispatchDrag(
          ctx,
          fromActionable.point,
          toActionable.point,
          { endpoints: [fromActionable, toActionable] },
          fromTarget,
          toTarget,
        ),
      );
      checkCancelled(ctx, true);
      const receipt: ActionReceipt = {
        action: 'drag',
        target: `[${fromTarget.record.ref}] ${fromTarget.description} -> [${toTarget.record.ref}] ${toTarget.description}`,
        mechanism: 'pointer',
        dispatched: outcome.dispatched,
        effect: evidence.effect,
        postcondition: evidence.postcondition,
      };
      return withPageState(ctx, args.observe, {
        receipt,
        data: { from: fromActionable.point, to: toActionable.point },
      });
    });
  });
}

/** The receipt's record of the gate. */
export function sensitivity(gate: GateResult): Pick<ActionReceipt, 'sensitive' | 'confirmedByUser' | 'allowedBy'> {
  const allowedBy = gate.allowedBy ? { allowedBy: gate.allowedBy } : {};
  return gate.category
    ? { sensitive: gate.category, confirmedByUser: gate.confirmedByUser, ...allowedBy }
    : gate.confirmedByUser
      ? { confirmedByUser: true, ...allowedBy }
      : allowedBy;
}

export async function hover(ctx: ToolContext, args: HoverArgs): Promise<ToolOutcome> {
  assertNoModal(ctx);
  return withTarget(ctx, args.target, async target => {
    const actionable = await waitForActionable(ctx, target, {
      pointer: true,
      overControls: true,
      budgetMs: args.timeoutMs,
    });
    type Feedback = ReturnType<ProbeApi['hoverFeedback']>;
    const sample = () =>
      ctx
        .tab()
        .probe?.call<Feedback>(target.frame, target.objectId, 'hoverFeedback')
        .catch(() => undefined);
    const before = await sample();
    const named =
      target.record.print.role === 'tooltip' ||
      /^hover\s*(on\s*me|me|here|over\s*me)$/i.test(target.record.print.name) ||
      /\btool\s*tip\b/i.test(args.expect?.text ?? '');
    let tooltip = named || !!before?.associated;
    let revealed = false;
    const { outcome, evidence } = await withEvidence(ctx, target, args.expect, {}, async () => {
      const moved = await dispatchHover(ctx, actionable.point, target);
      // Capture the transient result before normal settling or any subsequent input.
      const deadline = performance.now() + Math.min(args.timeoutMs ?? 600, 600);
      for (;;) {
        checkCancelled(ctx, true);
        if (ctx.tab().pending.length) break;
        const now = await sample();
        checkCancelled(ctx, true);
        tooltip ||= !!now?.associated;
        if (!tooltip || !before || !now?.over) break;
        revealed =
          now.status === 'shown'
            ? before.status !== 'shown'
            : now.status !== 'hidden' && !before.visible && now.visible;
        if (revealed || performance.now() >= deadline) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return moved;
    });
    checkCancelled(ctx, true);
    if (tooltip) {
      const met =
        revealed &&
        !evidence.dialog &&
        !evidence.navigation &&
        !evidence.newTab &&
        (!args.expect || evidence.postcondition?.status === 'met');
      const detail = met
        ? 'Tooltip appeared or its local status switched to visible while the pointer was over the target.'
        : 'Tooltip reveal not verified during hover. Static text, later reads and unrelated changes do not prove visibility.';
      evidence.effect = { verdict: met ? 'changed' : 'unattributable', signals: [detail] };
      evidence.postcondition = { status: met ? 'met' : 'unmet', detail };
    }
    const receipt: ActionReceipt = {
      action: 'hover',
      target: `[${target.record.ref}] ${target.description}`,
      mechanism: 'pointer',
      dispatched: outcome.dispatched,
      effect: evidence.effect,
      postcondition: evidence.postcondition,
    };
    return withPageState(ctx, args.observe, { receipt, data: { point: actionable.point } });
  });
}

const SCROLL_SETTLE_MS = 600;
async function verifyScrollScope(...args: Parameters<typeof assertDispatchScope>) {
  const [ctx] = args;
  checkCancelled(ctx, true);
  try {
    await assertDispatchScope(...args);
    assertNoModal(ctx);
  } catch (error) {
    throw afterInput(error, true, 'Scroll input was sent. Inspect before continuing.');
  }
  checkCancelled(ctx, true);
}

async function scrollState(ctx: ToolContext, target: ResolvedTarget | null): Promise<ScrollInfo> {
  const probe = ctx.tab().probe!;
  if (target) return probe.call<ScrollInfo>(target.frame, target.objectId, 'scrollInfo');
  const frames = await (await ctx.attach()).topology.frames();
  return probe.callGlobal<ScrollInfo>(frames[0], 'scrollInfo', null);
}

/** Polls the offset until it stops changing (smooth scrolling animates), within a budget. */
async function settleScroll(ctx: ToolContext, target: ResolvedTarget | null, before: ScrollInfo): Promise<ScrollInfo> {
  const start = performance.now();
  let last = before;
  let still = 0;
  while (performance.now() - start < SCROLL_SETTLE_MS) {
    await new Promise(resolve => setTimeout(resolve, 50));
    checkCancelled(ctx, true);
    const now = await scrollState(ctx, target);
    checkCancelled(ctx, true);
    still = now.top === last.top && now.left === last.left ? still + 1 : 0;
    last = now;
    if (still >= 2 && (now.top !== before.top || now.left !== before.left || performance.now() - start > 300)) break;
  }
  return last;
}

export async function scroll(ctx: ToolContext, args: ScrollArgs): Promise<ToolOutcome> {
  assertNoModal(ctx);
  // Scrolling to an element: bring it into view.
  if (args.to && typeof args.to === 'object') {
    return withTarget(ctx, args.to, async target => {
      const attachment = await ctx.attach();
      const { cdp } = attachment;
      const measure = () =>
        Promise.all([
          scrollOffset(cdp, target.frame.sessionId),
          ctx.tab().probe!.call<ScrollInfo>(target.frame, target.objectId, 'scrollInfo', true),
        ]);
      const [before, { ancestors: initial }] = await measure();
      await assertDispatchScope(ctx, attachment, target);
      assertNoModal(ctx);
      checkCancelled(ctx);
      ctx.tab().actionSeq++;
      await cdp.send(target.frame.sessionId, 'DOM.scrollIntoViewIfNeeded', {
        backendNodeId: target.record.backendNodeId,
      });
      checkCancelled(ctx, true);
      const [after, { ancestors: final }] = await measure();
      const same = initial && final && initial.length === final.length && initial.every((p, i) => p.id === final[i].id);
      const nested = same && initial.some((p, i) => p.top !== final[i].top || p.left !== final[i].left);
      const moved = before.x !== after.x || before.y !== after.y;
      const postcondition = args.expect ? await checkExpectation(ctx, target, args.expect, true) : undefined;
      await verifyScrollScope(ctx, attachment, target);
      const receipt: ActionReceipt = {
        action: 'scroll',
        target: `to [${target.record.ref}] ${target.description}`,
        mechanism: 'pointer',
        dispatched: true,
        effect: {
          verdict: !same ? 'unattributable' : moved || nested ? 'changed' : 'none',
          signals: !same
            ? ['scroll ancestry could not be verified']
            : [
                `viewport offset (${before.x},${before.y}) → (${after.x},${after.y}) px`,
                ...(nested ? ['ancestor scroll offset changed'] : []),
              ],
        },
        postcondition,
      };
      return withPageState(ctx, args.observe, { receipt });
    });
  }
  const run = async (container: ResolvedTarget | null): Promise<ToolOutcome> => {
    const attachment = await ctx.attach();
    const scope = container ?? { frame: (await attachment.topology.frames())[0] };
    if (!scope.frame) throw new LayerError('FRAME_DETACHED', 'The page has no active frame.');
    let point;
    if (container) {
      const needs = { pointer: true, overControls: true, budgetMs: args.timeoutMs };
      point = (await waitForActionable(ctx, container, needs)).point;
    } else {
      const { cdp } = attachment;
      const m = await cdp.send<{ cssLayoutViewport: { clientWidth: number; clientHeight: number } }>(
        undefined,
        'Page.getLayoutMetrics',
      );
      point = { x: m.cssLayoutViewport.clientWidth / 2, y: m.cssLayoutViewport.clientHeight / 2 };
    }
    const before = await scrollState(ctx, container);
    let deltaY: number;
    let deltaX = 0;
    if (args.to === 'top') deltaY = -before.top - 1;
    else if (args.to === 'bottom') deltaY = before.height - before.top;
    else if (args.by?.px !== undefined) deltaY = args.by.px;
    else deltaY = Math.round((args.by?.pages ?? 1) * before.clientHeight * 0.9);
    if (args.to === 'top') deltaX = 0;
    await assertDispatchScope(ctx, attachment, scope);
    checkCancelled(ctx);
    const outcome = await dispatchWheel(ctx, point, deltaX, deltaY, attachment);
    let after = await settleScroll(ctx, container, before);
    // Chrome limits how far one wheel event travels. "To the top" and "to the bottom" are one action made of up to
    // five wheel events, sent until the edge is reached; this is the mechanism, not a retry after a failure.
    for (let i = 1; i < 5 && (args.to === 'top' || args.to === 'bottom'); i++) {
      const done = args.to === 'top' ? after.top <= 0 : after.top + after.clientHeight >= after.height - 1;
      if (done) break;
      const previous = after;
      await verifyScrollScope(ctx, attachment, scope);
      await dispatchWheel(ctx, point, 0, args.to === 'top' ? -after.top - 1 : after.height - after.top, attachment);
      after = await settleScroll(ctx, container, previous);
      if (after.top === previous.top) break;
    }
    const postcondition = args.expect ? await checkExpectation(ctx, container, args.expect, true) : undefined;
    await verifyScrollScope(ctx, attachment, scope);
    const moved = after.top - before.top;
    const atEnd = after.top + after.clientHeight >= after.height - 1;
    const atStart = after.top <= 0;
    const signals = [`offset ${Math.round(before.top)} → ${Math.round(after.top)} px`];
    if (deltaY > 0 && atEnd) signals.push('end reached');
    if (deltaY < 0 && atStart) signals.push('top reached');
    const receipt: ActionReceipt = {
      action: 'scroll',
      target: container ? `[${container.record.ref}] ${container.description}` : 'page',
      mechanism: 'pointer',
      dispatched: outcome.dispatched,
      effect: { verdict: moved !== 0 ? 'changed' : 'none', signals },
      postcondition,
    };
    return withPageState(ctx, args.observe, {
      receipt,
      data: {
        before: { top: before.top, left: before.left },
        after: { top: after.top, left: after.left },
        atEnd,
        atStart,
      },
    });
  };
  return args.target ? withTarget(ctx, args.target, run) : run(null);
}
