// The confirmation gate: after resolve and actionability, before the baseline and dispatch, an action classified as
// submit, pay or delete waits for the user's approval in the side panel. Declining has no side effect. The protocol has
// no call that relaxes it; only the host changes the session's policy.
import { LayerError } from '../../protocol/errors';
import type { SensitiveCategory, UserStepDetails } from '../../protocol/results';
import type { FormFacts, ProbeState } from '../../probe';
import type { ToolContext } from '../controller';
import type { ConfirmAnswer, ConfirmRequest, FrameRecord } from '../ports';
import { classify } from './classify';
import type { Classification } from './classify';
import { resolveRecord } from './resolve';
import type { ResolvedTarget } from './resolve';
import { maskSecrets } from '../redact';
import { isSecretField, MASK } from '../perception/masking';
import { siteOf } from '../site';
import { quote } from '../text';

export type ConfirmPolicy = 'sensitive' | 'always' | 'never';

export interface GateInput {
  action: string;
  /** Only an unmodified primary double-click can be presented as one two-activation gesture. */
  gesture?: 'double' | 'other-multiple';
  contextClick?: boolean;
  sliderValue?: number;
  drawing?: boolean | 'selection' | 'tap';
  /** activate: a click or Enter/Space on a button or link; enter: Enter in a field; none: no classification. */
  mode: 'activate' | 'enter' | 'none';
  frame: FrameRecord;
  objectId: string;
  name: string;
  /** The name as printed, when `name` holds a masked value (`RefPrint.shown`). */
  shown?: string;
  role: string;
  description: string;
  intent?: string;
  /** The action puts text or an option into the element: into a secret field that is the user's step. */
  textInput?: boolean;
  /** A category fixed by the tool rather than classified: `upload` is always a write. */
  category?: SensitiveCategory;
}

export interface GateResult {
  /** Bound to this dispatch only. Recheck even between the two pointer presses. */
  taskCheck?: () => Promise<boolean>;
  /** An activation whose effect could not be established needs its own one-time approval. */
  uncertain?: boolean;
  /** The category, when the action was classified as sensitive (also under the 'never' policy). */
  category: SensitiveCategory | undefined;
  /** The user approved it (now, or earlier for this site). */
  confirmedByUser: boolean;
  /** A prompt was shown and answered: the target must be revalidated before dispatch. */
  prompted: boolean;
  reason: string;
  /** What was judged (`Judgement.basis`), when the action was classified: a later check must find the same. */
  basis?: string;
  /** Under a host write policy: how the write was allowed. */
  allowedBy?: 'user' | 'site-rule' | 'auto';
}

/** A classification with what it rests on: the category, its reason (names, amount) and, for a submission, where. */
export interface Judgement extends Classification {
  basis: string;
  uncertain?: boolean;
  reviewableDouble?: boolean;
  demo?: 'right' | 'double' | 'slider';
  drawingSurface?: boolean;
}

/** Page wording alone cannot authorize an otherwise unknown activation. */
async function routineActivation(
  ctx: ToolContext,
  frame: FrameRecord,
  objectId: string,
  role: string,
  facts: FormFacts,
): Promise<boolean> {
  if (facts.submitter) return !!facts.form?.search && facts.form.method.toLowerCase() === 'get';
  if (facts.isLink) {
    if (role !== 'link' || (facts.tag !== 'a' && facts.tag !== 'area')) return false;
    const destination = await ctx
      .tab()
      .probe!.call<{ kind: string; url: string; method: string } | null>(
        frame,
        objectId,
        'navigationTarget',
        'activate',
      );
    return destination?.kind === 'link' && destination.method === 'GET' && /^https?:\/\//i.test(destination.url);
  }
  // Focus a native editor or open the browser's own disclosure or selection UI.
  return (
    (facts.textEntry && (facts.tag === 'input' || facts.tag === 'textarea')) ||
    facts.tag === 'summary' ||
    facts.tag === 'select'
  );
}

let nextPrompt = 1;

/** Chrome's accessible name for the default button of the element's form owner (aria-labelledby included). */
async function defaultButtonName(ctx: ToolContext, frame: FrameRecord, objectId: string): Promise<string> {
  const backendNodeId = await ctx.tab().probe!.callForNode(frame, objectId, 'defaultButtonOf');
  if (!backendNodeId) return '';
  const { cdp } = await ctx.attach();
  const { nodes } = await cdp.send<{ nodes: Array<{ backendDOMNodeId?: number; name?: { value?: unknown } }> }>(
    frame.sessionId,
    'Accessibility.getPartialAXTree',
    { backendNodeId, fetchRelatives: false },
  );
  const name = nodes.find(n => n.backendDOMNodeId === backendNodeId)?.name?.value;
  return typeof name === 'string' ? name.trim() : '';
}

/**
 * Classifies an action on the live element: the probe's form facts, with Chrome's accessible name of the default button
 * for Enter. Also used before a later key of a sequence, when the page may have changed.
 */
export async function classifyOn(
  ctx: ToolContext,
  input: {
    mode: 'activate' | 'enter';
    frame: FrameRecord;
    objectId: string;
    name: string;
    shown?: string;
    role: string;
  },
): Promise<Judgement> {
  const facts = await ctx.tab().probe!.call<FormFacts>(input.frame, input.objectId, 'formFacts');
  if (input.mode === 'enter' && facts.form?.defaultButton) {
    // The probe only approximates names; the default button is judged by Chrome's accessible name too.
    const accessible = await defaultButtonName(ctx, input.frame, input.objectId).catch(() => '');
    if (accessible) facts.form.defaultButton.accessibleName = accessible;
  }
  // The name Chrome gave is what is classified. A reason quotes the name: when that name holds a masked value, the
  // reason (shown to the user and kept in the audit) quotes the name as it was printed instead.
  const judged = classify({ mode: input.mode, name: input.name, role: input.role, facts, url: input.frame.url });
  if (
    ctx.session.handover &&
    input.mode === 'activate' &&
    !judged.category &&
    !(await routineActivation(ctx, input.frame, input.objectId, input.role, facts))
  ) {
    const neutral = !facts.form && !facts.submitter && !facts.isLink && !facts.money && !facts.textEntry;
    const control =
      neutral && input.role === 'button' && facts.tag === 'button' && facts.type === 'button' && facts.localFeedback
        ? /^(double|right)[ -]click(?: me| here)?$/i.exec(input.name.trim())?.[1].toLowerCase()
        : undefined;
    return {
      category: null,
      uncertain: true,
      drawingSurface: neutral && facts.drawingSurface === true,
      demo: control === 'double' || control === 'right' ? control : neutral && facts.slider ? 'slider' : undefined,
      // Only eligibility to ASK about the full gesture. Names and sites never authorize it.
      reviewableDouble:
        input.role === 'button' &&
        facts.tag === 'button' &&
        !facts.form &&
        !facts.submitter &&
        !facts.isLink &&
        !facts.money &&
        !facts.textEntry,
      reason: 'This control may change the site. Its effect is unknown. Review this action before allowing it.',
      basis: JSON.stringify([input.frame.url, input.role, input.name, facts]),
    };
  }
  const name = input.name.trim();
  const result =
    input.shown !== undefined && name ? { ...judged, reason: judged.reason.split(name).join(input.shown) } : judged;
  return { ...result, basis: basisOf(result, input.mode, facts) };
}

/**
 * What a classification rests on, for binding an approval to the action: the category and its reason, which names the
 * control (for Enter, the default button) and any amount next to it, and, when the action submits a form, the form's
 * method and address. "Pay $5" and "Pay $500" are both `pay`, with different bases.
 */
export function basisOf(result: Classification, mode: 'activate' | 'enter', facts: FormFacts): string {
  const submits = facts.form && (mode === 'enter' || facts.submitter);
  const where = submits ? ` → ${facts.form!.method.toUpperCase()} ${facts.form!.action}` : '';
  return `${result.category ?? 'none'}: ${result.reason}${where}`;
}

/**
 * Classifies an action again at a moment input is about to activate something, after the page's handlers ran on
 * earlier input of the same action (the pointer moving over the target, a press, earlier keys). A sensitive category
 * the gate did not judge is `TARGET_CHANGED`: the page changed what the input does, and nobody was asked about that.
 */
export async function assertJudged(
  ctx: ToolContext,
  input: {
    mode: 'activate' | 'enter';
    frame: FrameRecord;
    objectId: string;
    name: string;
    shown?: string;
    role: string;
    description: string;
    action: string;
  },
  gate: GateResult,
  next: string,
): Promise<void> {
  if (ctx.session.confirmPolicy === 'never' && !ctx.session.handover) return;
  const now = await classifyOn(ctx, input);
  if (gate.category && gate.taskCheck && (now.category !== gate.category || !(await gate.taskCheck())))
    throw new LayerError('TARGET_CHANGED', 'The action or Turbo policy changed before dispatch. Observe again.');
  if (
    (now.uncertain || gate.uncertain) &&
    (!gate.uncertain ||
      !now.uncertain ||
      now.basis !== gate.basis ||
      !(gate.taskCheck ? await gate.taskCheck() : gate.confirmedByUser))
  ) {
    throw new LayerError(
      'TARGET_CHANGED',
      `${input.description} changed before ${next}. Observe and request a new decision.`,
    );
  }
  if (now.category && now.category !== gate.category) {
    throw new LayerError(
      'TARGET_CHANGED',
      `${input.description} changed during ${input.action}: ${next} would now be ${now.category} (${now.reason}), which the gate did not judge. Nothing was dispatched.`,
    );
  }
  // The same category is not enough: what was judged (and approved) must be what the input now does.
  if (now.category && gate.basis !== undefined && now.basis !== gate.basis) {
    throw new LayerError(
      'TARGET_CHANGED',
      `${input.description} changed during ${input.action}: ${next} would now be ${now.category} (${now.reason}), not what the gate judged (${gate.reason}). Nothing was dispatched.`,
    );
  }
}

/**
 * A check that failed after input of the action already reached the page: the error keeps its code, says what was
 * and was not sent in place of "Nothing was dispatched", and reports the delivery.
 */
export function afterInput(error: unknown, delivered: boolean, sent: string): unknown {
  if (!(error instanceof LayerError)) return error;
  return new LayerError(error.code, `${error.message.replace(/ Nothing was dispatched\.$/, '')} ${sent}`, {
    delivered,
    details: error.details,
  });
}

export async function confirmGate(ctx: ToolContext, input: GateInput): Promise<GateResult> {
  const session = ctx.session;
  const policy = session.confirmPolicy;
  let category: SensitiveCategory | undefined;
  let uncertain = false;
  let demo: 'double' | 'right' | 'drawing' | number | undefined;
  let reason = 'not classified';
  let basis: string | undefined;
  if (input.category) {
    category = input.category;
    reason = 'an upload sends a file to the site';
  } else if (input.mode !== 'none') {
    const result = await classifyOn(ctx, { ...input, mode: input.mode });
    category = result.category ?? undefined;
    uncertain = !!result.uncertain;
    if (!input.frame.parentFrameId && input.frame.loaderId && input.mode === 'activate') {
      if (result.demo === 'double' && input.gesture === 'double') demo = 'double';
      if (result.demo === 'right' && input.contextClick) demo = 'right';
      if (result.demo === 'slider') demo = input.sliderValue;
      if (input.drawing && result.drawingSurface) {
        const selection =
          input.role === 'paint-color' ||
          (input.role === 'paint-tool' &&
            /^(?:pencil|brush|airbrush|fill with color|pick color|eraser(?:\/color eraser)?|line|curve|rectangle|rounded rectangle|polygon|ellipse)$/i.test(
              input.name,
            ));
        if (input.drawing === 'selection' ? selection : input.role === 'canvas') demo = 'drawing';
      }
    }
    reason = result.reason;
    basis = result.basis;
    if (input.drawing) {
      if (category || !uncertain)
        throw new LayerError('NEEDS_USER', 'Only an unclassified drawing surface may receive a reviewed stroke.');
      reason =
        input.drawing === 'selection'
          ? 'Review this drawing control before selecting it.'
          : 'Allow one drawing gesture only if you requested it. Never approve a signature, transaction or verification challenge.';
    }
    if (input.gesture && (category || (uncertain && !(input.gesture === 'double' && result.reviewableDouble)))) {
      throw new LayerError(
        'INVALID_ARGUMENT',
        `${input.description} is a ${category ?? 'potential write'} action (${reason}). Only a single activation can be requested. Nothing was dispatched.`,
      );
    }
    if (input.gesture === 'double' && uncertain)
      reason =
        'The effect is unknown. Each click may change the site. Allow both clicks only if you intend this double-click.';
  }
  // Protected steps are the user's, decided before any policy is asked.
  if (session.handover && input.textInput && input.objectId) {
    const state = await ctx.tab().probe!.call<ProbeState>(input.frame, input.objectId, 'state');
    if (isSecretField(state, input.name)) {
      const url = (await ctx.controller.host.tabs.get(ctx.tab().tabId))?.url ?? '';
      throw new LayerError(
        'USER_STEP',
        `${input.description} is a secret field (a password, a card number, a security code or a one-time code). Typing into it is the user's step: nothing was sent.`,
        { details: { reason: 'secret', target: input.description, site: siteOf(url) } satisfies UserStepDetails },
      );
    }
  }
  const tabUrl = (await ctx.controller.host.tabs.get(ctx.tab().tabId))?.url ?? '';
  const site = siteOf(tabUrl);
  const question = {
    category: category === 'submit' || category === 'delete' || category === 'upload' ? category : ('action' as const),
    site,
    tabId: ctx.tab().tabId,
  };
  const hostDecision =
    (uncertain || (category && category !== 'pay')) && session.decideWrite
      ? await session.decideWrite(question)
      : undefined;
  if (session.handover && (category === 'pay' || (category === 'grant' && !hostDecision?.turbo))) {
    const payUrl = tabUrl;
    throw new LayerError(
      'USER_STEP',
      `${input.description} is ${category === 'pay' ? 'a payment' : 'an access grant'} (${reason}). It is the user's step: nothing was dispatched.`,
      { details: { reason: category, target: input.description, site: siteOf(payUrl) } satisfies UserStepDetails },
    );
  }
  // Keep the original classification and its target binding. Turbo never simulates a user approval.
  if (hostDecision?.turbo && session.decideWrite) {
    const decide = session.decideWrite;
    const frameHost = input.frame?.url ? siteOf(input.frame.url) : site;
    const allowed = async (host: string) => {
      const d = await decide({ ...question, site: host });
      return d.turbo === true && d.decision === 'run' && !d.siteAsks;
    };
    const taskCheck = async () => {
      if (
        ctx.signal?.aborted ||
        ctx.tab().tabId !== question.tabId ||
        session.decideWrite !== decide ||
        (await ctx.controller.host.tabs.get(question.tabId))?.url !== tabUrl ||
        !(await allowed(site))
      )
        return false;
      if (frameHost !== site && !(await allowed(frameHost))) return false;
      if (input.mode !== 'none' && ctx.tab().probe) {
        const dest = await ctx
          .tab()
          .probe!.call<{ url: string } | null>(input.frame, input.objectId, 'navigationTarget', input.mode);
        if (dest?.url && siteOf(dest.url) !== site && !(await allowed(siteOf(dest.url)))) return false;
      }
      return !ctx.signal?.aborted && (await allowed(site));
    };
    if (
      policy === 'always' ||
      !site ||
      hostDecision.siteAsks ||
      hostDecision.decision !== 'run' ||
      !(await taskCheck())
    )
      throw new LayerError(
        'URL_NOT_ALLOWED',
        'Turbo skipped this action because of site restrictions or a changed context. Do not retry it.',
      );
    if (
      uncertain &&
      !input.name.trim() &&
      !input.drawing &&
      input.sliderValue === undefined &&
      !input.gesture &&
      !input.contextClick
    )
      throw new LayerError(
        'NOT_INTERACTABLE',
        'This control has no accessible label. Use a clearly identified alternative.',
      );
    return {
      category,
      confirmedByUser: false,
      prompted: false,
      reason,
      basis,
      allowedBy: 'auto',
      taskCheck,
      ...(uncertain ? { uncertain: true } : {}),
    };
  }
  // A host write policy decides classified writes; otherwise the session's fixed confirmation policy does, as in the
  // test panel.
  let canRemember = category === 'submit';
  let siteAsks = false;
  if (session.decideWrite && (category === 'submit' || category === 'delete' || category === 'upload')) {
    const decision = hostDecision!;
    if (decision.decision === 'run' && !decision.siteAsks) {
      return { category, confirmedByUser: false, prompted: false, reason, basis, allowedBy: decision.by ?? 'auto' };
    }
    siteAsks = decision.siteAsks === true;
    canRemember = decision.canRemember && !siteAsks;
  } else if (uncertain && session.decideWrite) {
    // A site rule, model intent or a matching label never grants permission.
    const decision = session.decideWrite;
    const question = { category: 'action' as const, site, tabId: ctx.tab().tabId };
    const policyAnswer = hostDecision!;
    siteAsks = policyAnswer.siteAsks === true;
    const claim = session.hooks?.claimGesture;
    if (
      policy !== 'always' &&
      demo !== undefined &&
      claim &&
      policyAnswer.siteAsks === false &&
      site &&
      input.frame.url === tabUrl
    ) {
      const current = await claim(question.tabId, tabUrl, demo);
      if (current) {
        const taskCheck = async () =>
          session.hooks.claimGesture === claim &&
          ctx.tab().tabId === question.tabId &&
          (await decision(question)).siteAsks === false &&
          (await current()) &&
          session.hooks.claimGesture === claim &&
          !ctx.signal?.aborted;
        return {
          category,
          uncertain: true,
          confirmedByUser: false,
          prompted: false,
          taskCheck,
          reason:
            demo === 'drawing'
              ? 'Requested drawing in this local editor'
              : 'Requested demonstration on the current document',
          basis,
          allowedBy: 'auto',
        };
      }
    }
    canRemember = false;
  } else {
    const needed = uncertain || policy === 'always' || (policy === 'sensitive' && category !== undefined);
    if (!needed) return { category, confirmedByUser: false, prompted: false, reason, basis };
  }

  let origin = tabUrl;
  try {
    origin = new URL(tabUrl).origin;
  } catch {
    // keep the raw URL
  }
  if (!session.decideWrite && category === 'submit' && session.rememberedSubmitOrigins.has(origin)) {
    return {
      category,
      confirmedByUser: true,
      prompted: false,
      reason: `${reason}; approved earlier for ${origin}`,
      basis,
    };
  }
  const prompt = ctx.controller.host.prompt;
  if (!prompt) {
    throw new LayerError(
      'NEEDS_USER',
      `${input.description} is a ${category ?? 'confirmed'} action and needs the user's approval, but no one can be asked here.`,
    );
  }
  // The card names the frame's host and the destination's host when they differ from the site (section 8).
  const frameHost = input.frame.url ? siteOf(input.frame.url) : '';
  const destination =
    input.mode !== 'none'
      ? await ctx
          .tab()
          .probe!.call<{ url: string } | null>(input.frame, input.objectId, 'navigationTarget', input.mode)
          .catch(() => null)
      : null;
  const destinationHost = destination ? siteOf(destination.url) : '';
  const request: ConfirmRequest = maskSecrets<ConfirmRequest>(
    {
      id: `c${nextPrompt++}`,
      tabId: ctx.tab().tabId,
      category: category ?? 'action',
      action: input.action,
      target: input.description,
      origin,
      site,
      ...(frameHost && frameHost !== site ? { frameHost } : {}),
      ...(destinationHost && destinationHost !== site ? { destinationHost } : {}),
      intent: input.intent,
      reason,
      canRemember,
      ...(siteAsks ? { siteAsks: true } : {}),
    },
    ctx.tab().secrets,
    MASK,
  );
  const tab = ctx.tab();
  const modal = { kind: 'confirmation' as const, detail: `${request.category}: ${request.action} ${request.target}` };
  tab.pending.push(modal);
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  ctx.signal?.addEventListener('abort', onAbort);
  // A session can wait without a clock (Infinity): the card waits until it is answered, the call is cancelled (Stop)
  // or the tab closes.
  const timeoutMs = session.config.confirmTimeoutMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  ctx.controller.audit({
    at: new Date().toISOString(),
    sessionId: session.id,
    tool: '(confirmation)',
    args: request,
    ok: true,
    tabId: request.tabId,
    ms: 0,
  });
  const start = performance.now();
  let answer: ConfirmAnswer | 'timeout' | 'cancelled';
  try {
    answer = await Promise.race([
      prompt.confirm(request, controller.signal),
      new Promise<'timeout'>(resolve => {
        if (Number.isFinite(timeoutMs)) timer = setTimeout(() => resolve('timeout'), timeoutMs);
      }),
      new Promise<'cancelled'>(resolve => controller.signal.addEventListener('abort', () => resolve('cancelled'))),
    ]);
  } finally {
    clearTimeout(timer);
    // The prompt is withdrawn whatever ended the wait, so a late answer has no effect.
    controller.abort();
    ctx.signal?.removeEventListener('abort', onAbort);
    tab.pending = tab.pending.filter(m => m !== modal);
  }
  ctx.controller.audit({
    at: new Date().toISOString(),
    sessionId: session.id,
    tool: '(confirmation answer)',
    args: { id: request.id, category: request.category, answer },
    ok: answer === 'approve' || answer === 'approve-remember',
    tabId: request.tabId,
    ms: Math.round(performance.now() - start),
  });
  if (answer === 'timeout') {
    throw new LayerError(
      'CONFIRMATION_TIMEOUT',
      `The user did not answer within ${Math.round(timeoutMs / 1000)} s. ${input.description} was not activated.`,
    );
  }
  if (answer === 'cancelled')
    throw new LayerError('CANCELLED', 'The call was cancelled while the user was being asked.');
  // Only an approval approves: any other answer, one the host should never give included, is a decline.
  if (answer !== 'approve' && answer !== 'approve-remember')
    throw new LayerError(
      'USER_DECLINED',
      `The user declined: ${input.action} ${input.description}. Nothing was dispatched.`,
    );
  // The approval was for this site: the tab must still be on it.
  const now = siteOf((await ctx.controller.host.tabs.get(ctx.tab().tabId))?.url ?? '');
  if (now !== site || (await ctx.controller.host.tabs.get(ctx.tab().tabId))?.url !== tabUrl) {
    throw new LayerError(
      'TARGET_CHANGED',
      `The tab left ${quote(site)} while the user decided (it is on ${quote(now)} now). Nothing was dispatched.`,
    );
  }
  // Under a host policy the host stores the site rule from the answer it gave; the session remembers nothing.
  if (!session.decideWrite && answer === 'approve-remember' && category === 'submit') {
    session.rememberedSubmitOrigins.add(origin);
  }
  return {
    category,
    confirmedByUser: true,
    prompted: true,
    reason,
    basis,
    allowedBy: 'user',
    ...(uncertain ? { uncertain: true } : {}),
  };
}

/**
 * Runs the gate for an action on a resolved target. When the user was asked, the target is resolved and checked
 * again, because the page may have changed while the user decided.
 */
export async function gateTarget<T extends { target: ResolvedTarget }>(
  ctx: ToolContext,
  current: T,
  input: Omit<GateInput, 'frame' | 'objectId' | 'name' | 'role' | 'description'>,
  reacquire: (target: ResolvedTarget) => Promise<T>,
): Promise<{ state: T; gate: GateResult }> {
  const t = current.target;
  const gate = await confirmGate(ctx, {
    ...input,
    frame: t.frame,
    objectId: t.objectId,
    name: t.record.print.name,
    shown: t.record.print.shown,
    role: t.record.print.role,
    description: t.description,
  });
  if (!gate.prompted) return { state: current, gate };
  await ctx.tab().probe?.release(t.frame, t.objectId);
  const fresh = await resolveRecord(ctx, t.record, t.via);
  return { state: await reacquire(fresh), gate };
}
