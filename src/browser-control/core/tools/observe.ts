// The read-only tools: snapshot, find, read, screenshot. Observation is read-only.
import { LayerError } from '../../protocol/errors';
import type { FindArgs, ReadArgs, ScreenshotArgs, SnapshotArgs } from '../../protocol/schemas';
import type { FindMatch, ScreenshotData, SnapshotData } from '../../protocol/results';
import type { ToolContext, ToolOutcome } from '../controller';
import { lookupRef } from '../refs';
import type { RefRecord, Shown } from '../refs';
import { captureTier1 } from '../perception/capture';
import { buildObservation } from '../perception/observe';
import type { Observation } from '../perception/observe';
import type { ONode } from '../perception/outline';
import { renderLine } from '../perception/outline';
import { renderContent, sliceContent } from '../perception/read';
import { cleanText } from '../perception/ax';
import { quadBounds, scrollOffset, topLevelQuad } from '../geometry';
import { blankBoxes, drawLabels, presentedBoxes } from './labels';
import { compactOps, diffLines, renderDiff } from '../perception/diff';
import type { FrameRecord } from '../ports';
import { rememberSecret } from '../redact';
import { quote } from '../text';
import { checkFrameScope, blockedFrames } from '../url-policy';

/** A capture is reused by read-only helpers only right after it, with no action in between. */
const REUSE_MS = 2_000;

/** The refs with the print this observation showed for each. */
function shownOf(observation: Observation, refs: string[]): Array<[string, Shown]> {
  return refs.flatMap(ref => {
    const what = observation.shown.get(ref);
    return what ? [[ref, what] as [string, Shown]] : [];
  });
}

/** Captures the tab and builds an observation. Does not change the session's known set. */
export async function observeTab(
  ctx: ToolContext,
  options: { mode?: 'interactive' | 'all'; scope?: RefRecord; window?: 'viewport' | 'near' | 'page' } = {},
): Promise<Observation> {
  const attachment = await ctx.attach();
  const tab = ctx.tab();
  const blocked = ctx.session?.urlPolicy?.blocked;
  const capture = await captureTier1(tab.tabId, attachment.cdp, attachment.topology, tab.capture, blocked);
  if (blocked !== ctx.session?.urlPolicy?.blocked)
    throw new LayerError('URL_NOT_ALLOWED', 'Site permissions changed. Observe again.');
  ctx.controller.registry.reconcile(tab.tabId, capture.frames);
  if (capture.frames[0]?.status !== 'captured') {
    ctx.session.known.replace(tab.tabId, []);
    throw new LayerError(
      'CAPTURE_FAILED',
      `The page could not be captured: ${capture.frames[0]?.reason ?? 'no main frame'}`,
    );
  }
  const observation = buildObservation(capture, ctx.controller.registry, {
    mode: options.mode ?? 'all',
    window: options.window,
    scope: options.scope ? { frameId: options.scope.frameId, backendNodeId: options.scope.backendNodeId } : undefined,
    budget: ctx.session.config.budget,
  });
  for (const secret of observation.secrets) rememberSecret(tab.secrets, secret);
  if (!options.scope && (options.mode ?? 'all') === 'all') {
    tab.last = {
      observation,
      actionSeq: tab.actionSeq,
      at: Date.now(),
      loaders: capture.frames.map(f => [f.frameId, f.loaderId] as [string, string]),
    };
  }
  return observation;
}

/** The last full observation if it may be reused, else a new one. */
export async function recentObservation(ctx: ToolContext): Promise<Observation> {
  const tab = ctx.tab();
  const last = tab.last;
  if (last && last.actionSeq === tab.actionSeq && Date.now() - last.at < REUSE_MS && tab.attachment) {
    // Reuse only if no frame has loaded a new document since (a reload by the page or the user is not an action).
    const frames = await tab.attachment.topology.frames();
    const loaders = new Map(frames.map(f => [f.frameId, f.loaderId]));
    if (
      !blockedFrames(frames, ctx.session?.urlPolicy?.blocked).size &&
      frames.length === last.loaders.length &&
      last.loaders.every(([frameId, loaderId]) => loaders.get(frameId) === loaderId)
    )
      return last.observation;
  }
  return observeTab(ctx);
}

export async function snapshot(
  ctx: ToolContext,
  args: SnapshotArgs,
  as: 'full' | 'diff' = 'full',
): Promise<ToolOutcome<SnapshotData>> {
  const tab = ctx.tab();
  const scope = args.scope ? lookupRef(ctx.controller.registry, ctx.session.known, args.scope, tab.tabId) : undefined;
  const observation = await observeTab(ctx, { mode: args.mode, scope, window: args.window });
  const previous = ctx.session.seen.get(tab.tabId);
  if (scope) ctx.session.known.add(tab.tabId, shownOf(observation, observation.refs));
  // A full outline, or a diff against it, leaves the known set equal to the fresh outline's refs: refs added by a
  // diff are accepted, refs it removed are not.
  else ctx.session.known.replace(tab.tabId, shownOf(observation, observation.refs));
  tab.rev++;
  const notices = [...observation.notices];
  const snapshotText = `${observation.header}\n${observation.body}`;
  const lines = snapshotText.split('\n');
  const data: SnapshotData = {
    status: observation.status,
    refs: observation.refs.length,
    frames: observation.frames,
    notices,
    captureMs: observation.captureMs,
  };
  const page = { tabId: tab.tabId, url: observation.url, title: observation.title, rev: tab.rev };
  if (!scope) ctx.session.seen.set(tab.tabId, { rev: tab.rev, lines });
  if (as === 'diff' && !scope && previous) {
    const ops = diffLines(previous.lines, lines);
    const changedLines = ops ? ops.filter(o => o.op !== 'keep').length : Infinity;
    // A diff larger than half the outline is no saving: the full outline is returned instead.
    if (ops && changedLines <= Math.max(10, lines.length / 2)) {
      const diff = renderDiff(ops, previous.rev);
      return {
        page: { ...page, changed: 'diff', snapshot: diff.text, diff: { since: previous.rev, ops: compactOps(ops) } },
        data: {
          ...data,
          diff: { since: previous.rev, ops: compactOps(ops), added: diff.added, removed: diff.removed },
        },
        lines: [
          `diff · tab ${tab.tabId} · rev ${previous.rev} → ${tab.rev} · +${diff.added.length} −${diff.removed.length} ~${diff.changed} refs`,
        ],
        pageText: diff.text,
        notices,
      };
    }
    notices.push('The changes are larger than half the outline; the full outline is returned.');
  } else if (as === 'diff' && !scope) {
    notices.push('No earlier outline of this tab was seen; the full outline is returned.');
  }
  return {
    page: { ...page, changed: 'full', snapshot: snapshotText },
    data,
    lines: [`snapshot · tab ${tab.tabId} · rev ${tab.rev} · ${observation.refs.length} refs`],
    pageText: snapshotText,
    notices: notices.filter(Boolean),
  };
}

function findNode(nodes: ONode[], frameId: string, backendNodeId: number): ONode | undefined {
  for (const n of nodes) {
    if (n.frameId === frameId && n.backendNodeId === backendNodeId) return n;
    const inner = findNode(n.children, frameId, backendNodeId);
    if (inner) return inner;
  }
  return undefined;
}

function actionableNodes(nodes: ONode[], out: ONode[] = []): ONode[] {
  for (const n of nodes) {
    if (n.ref) out.push(n);
    actionableNodes(n.children, out);
  }
  return out;
}

export async function find(ctx: ToolContext, args: FindArgs): Promise<ToolOutcome<FindMatch[]>> {
  const empty = !args.role?.trim() && !args.name?.trim() && !args.text?.trim();
  const tab = ctx.tab();
  const observation = await recentObservation(ctx);
  let roots = observation.tree;
  if (args.within) {
    const within = lookupRef(ctx.controller.registry, ctx.session.known, args.within, tab.tabId);
    const node = findNode(roots, within.frameId, within.backendNodeId);
    if (!node) throw new LayerError('NODE_DETACHED', `Ref ${args.within} is no longer in the page`);
    roots = node.children;
  }
  const role = args.role?.trim().toLowerCase();
  const cleanQ = (s: string) =>
    cleanText(s)
      .replace(/\.{3}$|…$/, '')
      .trim()
      .toLowerCase();
  const name = args.name ? cleanQ(args.name) : undefined;
  const text = args.text ? cleanQ(args.text) : undefined;
  const matches = actionableNodes(roots).filter(n => {
    if (role && n.role.toLowerCase() !== role && n.rawRole.toLowerCase() !== role) return false;
    const cleanNName = cleanQ(n.name ?? '');
    const cleanNVal = cleanQ(n.value ?? '');
    const matchName =
      !name ||
      cleanNName.includes(name) ||
      (name.length >= 4 && cleanNName.length >= 4 && (name.startsWith(cleanNName) || cleanNName.startsWith(name)));
    const matchText =
      !text ||
      cleanNName.includes(text) ||
      (text.length >= 4 && cleanNName.length >= 4 && (text.startsWith(cleanNName) || cleanNName.startsWith(text))) ||
      (!n.masked &&
        (cleanNVal.includes(text) ||
          (text.length >= 4 && cleanNVal.length >= 4 && (text.startsWith(cleanNVal) || cleanNVal.startsWith(text)))));
    return matchName && matchText;
  });
  const limit = args.limit ?? 20;
  const shown = matches.slice(0, limit);
  // The baseline is what this observation shows, even when it is a reused one.
  ctx.session.known.add(
    tab.tabId,
    shownOf(
      observation,
      shown.map(n => n.ref!),
    ),
  );
  const data = shown.map(n => ({ ref: n.ref!, line: renderLine(n), tabId: tab.tabId }));
  const notices =
    matches.length > limit ? [`… ${matches.length - limit} more matches; raise limit or narrow the query.`] : [];
  if (empty) notices.unshift('Showing current controls. Narrow find with name, text or role.');
  return {
    data,
    lines: [`find · tab ${tab.tabId} · ${matches.length} match${matches.length === 1 ? '' : 'es'}`],
    pageText: data.length ? data.map(d => d.line).join('\n') : undefined,
    notices,
  };
}

export async function read(
  ctx: ToolContext,
  args: ReadArgs,
): Promise<
  ToolOutcome<{
    content: string;
    offset: number;
    remaining: number;
    readSource?: { tabId: number; url: string; title: string };
  }>
> {
  const tab = ctx.tab();
  const observation = await recentObservation(ctx);
  let roots = observation.tree;

  if (args.ref) {
    const record = lookupRef(ctx.controller.registry, ctx.session.known, args.ref, tab.tabId);
    const node = findNode(roots, record.frameId, record.backendNodeId);
    if (!node) throw new LayerError('NODE_DETACHED', `Ref ${args.ref} is no longer in the page`);
    roots = [node];
  }
  // Render only the masked observation. Page globals and raw field state have no reference boundary.
  const content = renderContent(roots, args.format ?? 'markdown');
  const offset = args.offset ?? 0;
  const { text, remaining } = sliceContent(content, offset, args.maxChars ?? 20_000);
  const notices = remaining ? [`… ${remaining} more characters; continue with offset ${offset + text.length}.`] : [];
  // Bind the read to its own capture. A mixed-frame read cannot establish
  // which site supplied the text. A scoped read of the main document can.
  const main = tab.last?.loaders[0]?.[0];
  const inMain = (node: ONode): boolean => node.frameId === main && node.children.every(inMain);
  const url = URL.canParse(observation.url) ? new URL(observation.url) : null;
  const readSource =
    url?.protocol === 'https:' && main && roots.every(inMain)
      ? { tabId: tab.tabId, url: url.origin + url.pathname, title: observation.title }
      : undefined;
  return {
    data: { content: text, offset, remaining, ...(readSource ? { readSource } : {}) },
    lines: [`read · tab ${tab.tabId} · ${quote(observation.title)} · ${text.length} characters`],
    pageText: text,
    notices,
  };
}

// Screen points never become CDP targets. A viewport capture can identify a
// single known drawing control. Any action invalidates the map.
interface PaintBox {
  ref: string;
  x: number;
  y: number;
  width: number;
  height: number;
  role: string;
  name: string;
  backendNodeId: number;
}
const paintViews = new WeakMap<
  ToolContext['session'],
  { tab: ReturnType<ToolContext['tab']>; seq: number; at: number; boxes: PaintBox[]; url: string; loader: string }
>();
export function consumePaintPoint(ctx: ToolContext, p: { x: number; y: number }) {
  const view = paintViews.get(ctx.session);
  paintViews.delete(ctx.session);
  const hits = view?.boxes.filter(b => p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height);
  if (
    !view ||
    view.tab !== ctx.tab() ||
    view.seq !== view.tab.actionSeq ||
    Date.now() - view.at > 30000 ||
    hits?.length !== 1
  )
    throw new LayerError(
      'CAPABILITY_DISABLED',
      'No unique fresh drawing control here. Use snapshot {} and click by ref, or screenshot {} for the current viewport. Never guess screen points.',
    );
  return { box: hits[0], url: view.url, loader: view.loader };
}

export async function screenshot(ctx: ToolContext, args: ScreenshotArgs): Promise<ToolOutcome<ScreenshotData>> {
  const attachment = await ctx.attach();
  const tab = ctx.tab();
  const { cdp } = attachment;
  paintViews.delete(ctx.session);
  const seq = tab.actionSeq;
  const frames = await attachment.topology.frames();
  checkFrameScope(frames, ctx.session?.urlPolicy?.blocked);
  const scroll = await scrollOffset(cdp, undefined);
  let clip: { x: number; y: number; width: number; height: number } | undefined;
  let origin = { x: scroll.x, y: scroll.y };
  if (args.ref) {
    const record = lookupRef(ctx.controller.registry, ctx.session.known, args.ref, tab.tabId);
    const frame = frames.find(f => f.frameId === record.frameId);
    if (!frame) throw new LayerError('FRAME_DETACHED', `The frame of ${args.ref} is gone`);
    const quad = await topLevelQuad(cdp, frames, frame, record.backendNodeId, root =>
      tab.probe!.callGlobal(root, 'viewport'),
    );
    if (!quad) throw new LayerError('NOT_VISIBLE', `${args.ref} has no box to capture`);
    const b = quadBounds(quad);
    // Page.captureScreenshot clips in document coordinates; quads are viewport coordinates.
    clip = { x: b.x + scroll.x, y: b.y + scroll.y, width: Math.max(1, b.width), height: Math.max(1, b.height) };
    origin = { x: clip.x, y: clip.y };
  } else if (args.fullPage) {
    origin = { x: 0, y: 0 };
  }
  // The outline says which field values are masked; the image hides the same ones.
  const observation = await recentObservation(ctx);
  const shot = await attachment.page.screenshot({ fullPage: !args.ref && args.fullPage, clip });
  if (ctx.session?.urlPolicy?.blocked?.length)
    checkFrameScope(await attachment.topology.frames(), ctx.session.urlPolicy.blocked);
  // A clipped image is as wide as its clip. A viewport image is as wide as the viewport with its scrollbar, which
  // the layout viewport of Page.getLayoutMetrics leaves out, so that width is read in the page (the probe).
  let cssWidth = clip?.width;
  if (cssWidth === undefined) {
    cssWidth = args.fullPage
      ? (await cdp.send<{ cssContentSize: { width: number } }>(undefined, 'Page.getLayoutMetrics')).cssContentSize.width
      : (await tab.probe!.callGlobal<{ width: number }>(frames[0], 'viewport')).width;
  }
  const scale = shot.width / Math.max(1, cssWidth);
  let base64 = shot.base64;
  try {
    const hidden = [...hiddenNodes(observation.tree), ...observation.unplaced];
    if (hidden.length && (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(cssWidth) || cssWidth <= 0))
      throw new Error('Invalid image scale.');
    base64 = await blankBoxes(base64, await boxesOf(ctx, hidden, frames, origin, true), scale);
  } catch (error) {
    // The next screenshot captures afresh rather than reuse an observation the page has moved on from.
    tab.last = undefined;
    throw new LayerError(
      'CAPTURE_FAILED',
      `The screenshot could not be returned with its sensitive values masked: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  let labelled = 0;
  if (args.labels) {
    // Only what the image shows is presented: a ref outside a cropped image keeps the baseline it had.
    const image = clip ?? { width: shot.width / scale, height: shot.height / scale };
    const boxes = presentedBoxes(await boxesOf(ctx, observation.entries.slice(0, 300), frames, origin), image);
    labelled = boxes.length;
    base64 = await drawLabels(base64, boxes, scale);
    ctx.session.known.add(
      tab.tabId,
      shownOf(
        observation,
        boxes.map(b => b.ref),
      ),
    );
  }
  let paintText: string | undefined;
  const main = frames.find(f => !f.parentFrameId);
  if (
    !args.ref &&
    !args.fullPage &&
    main?.loaderId &&
    observation.entries &&
    tab.actionSeq === seq &&
    Number.isFinite(scale) &&
    scale > 0
  ) {
    const controls = observation.entries
      .filter(
        e =>
          e.frameId === main.frameId &&
          ['paint-tool', 'paint-color', 'canvas'].includes(e.role) &&
          observation.shown.get(e.ref)?.source === 'layout',
      )
      .slice(0, 80);
    if (controls.some(e => e.role === 'canvas') && controls.some(e => e.role === 'paint-tool')) {
      const rects = presentedBoxes(await boxesOf(ctx, controls, frames, origin), {
        width: shot.width / scale,
        height: shot.height / scale,
      });
      const boxes = rects.map(b => {
        const e = controls.find(i => i.ref === b.ref)!;
        return { ...b, role: e.role, name: e.name, backendNodeId: e.backendNodeId };
      });
      if (boxes.length && tab.actionSeq === seq) {
        ctx.session.known.add(
          tab.tabId,
          shownOf(
            observation,
            boxes.map(b => b.ref),
          ),
        );
        paintViews.set(ctx.session, { tab, seq, at: Date.now(), boxes, url: main.url, loader: main.loaderId });
        paintText = boxes
          .map(
            b =>
              '[' +
              b.ref +
              '] ' +
              b.role +
              ' ' +
              quote(b.name, 64) +
              ' CSS center ' +
              Math.round(b.x + b.width / 2) +
              ',' +
              Math.round(b.y + b.height / 2),
          )
          .join('\n');
      }
    }
  }
  return {
    pageText: paintText,
    data: { mimeType: 'image/png', base64, width: shot.width, height: shot.height, scale, origin },
    lines: [
      ...(paintText
        ? [
            'Drawing map: use paint-tool and paint-color refs for controls. For a stroke use drag with the same canvas ref at both ends. Only tap a unique visible CSS point from this viewport immediately after screenshot. Any action invalidates the point map. Never guess a point.',
          ]
        : []),
      `screenshot · tab ${tab.tabId} · ${shot.width}×${shot.height} px · scale ${scale.toFixed(2)}${args.labels ? ` · ${labelled} labels` : ''}`,
    ],
  };
}

/** Nodes a screenshot paints over: masked values and options, and frames whose content was not captured or placed. */
function hiddenNodes(roots: ONode[]): Array<{ frameId: string; backendNodeId: number }> {
  const out: Array<{ frameId: string; backendNodeId: number }> = [];
  const walk = (n: ONode) => {
    if (n.masked || n.unseen) {
      if (n.backendNodeId === undefined) throw new Error('Missing mask target.');
      out.push({ frameId: n.frameId, backendNodeId: n.backendNodeId });
    }
    n.children.forEach(walk);
  };
  roots.forEach(walk);
  return out;
}

/** Labels may be skipped. A missing redaction box cannot prove that the captured pixels were safe. */
async function boxesOf<T extends { frameId: string; backendNodeId: number; ref?: string }>(
  ctx: ToolContext,
  nodes: T[],
  frames: FrameRecord[],
  origin: { x: number; y: number },
  required = false,
): Promise<Array<{ ref: string; x: number; y: number; width: number; height: number }>> {
  const attachment = await ctx.attach();
  const scroll = await scrollOffset(attachment.cdp, undefined);
  const boxes = await Promise.all(
    nodes.map(async e => {
      const frame = frames.find(f => f.frameId === e.frameId);
      if (!frame) {
        if (required) throw new Error('Missing mask frame.');
        return null;
      }
      const quad = await topLevelQuad(attachment.cdp, frames, frame, e.backendNodeId, root =>
        ctx.tab().probe!.callGlobal(root, 'viewport'),
      ).catch(() => null);
      if (!quad) {
        if (required) throw new Error('Missing mask bounds.');
        return null;
      }
      const b = quadBounds(quad);
      if (
        required &&
        (!(b.width > 0 && b.height > 0) ||
          ![b.x, b.y, b.width, b.height, scroll.x, scroll.y, origin.x, origin.y].every(Number.isFinite))
      )
        throw new Error('Invalid mask bounds.');
      return {
        ref: e.ref ?? '',
        x: b.x + scroll.x - origin.x,
        y: b.y + scroll.y - origin.y,
        width: b.width,
        height: b.height,
      };
    }),
  );
  return boxes.filter((b): b is NonNullable<typeof b> => b !== null && b.width > 0 && b.height > 0);
}
