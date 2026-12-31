// Plain-language rows of the activity block, built from the call's arguments and the layer's receipt. Page strings are
// kept as the layer quoted them («…») and rendered as text.
import type { PanelState } from './state';
import { runTag, taskEntries, safeAction, stopReason, taskStatus } from './task-log';
import type { ToolRow } from '@src/ui/protocol';
import { t } from '@src/ui/i18n';
import type { MessageKey } from '@src/ui/i18n';

interface LeanResult {
  ok?: boolean;
  error?: { code: string; message: string; hint?: string };
  receipt?: {
    target?: string;
    sensitive?: string;
    allowedBy?: 'user' | 'site-rule' | 'auto';
    effect?: { verdict: string; signals: string[] };
    navigation?: { url: string };
    downloads?: Array<{ name: string; url: string }>;
  };
  page?: { url: string; title: string };
  data?: Record<string, unknown>;
}

export interface ActivityLine {
  label: string;
  /** "no effect", "submit · allowed by you" and the like. */
  tags: string[];
  /** Detail lines: an address the agent wrote, requests seen during an unclassified action. */
  details: string[];
}

const LABELS: Record<string, MessageKey> = {
  snapshot: 'act.snapshot',
  find: 'act.find',
  screenshot: 'act.screenshot',
  wait: 'act.wait',
  click: 'act.click',
  drag: 'act.drag',
  set: 'act.set',
  type: 'act.type',
  press: 'act.press',
  hover: 'act.hover',
  scroll: 'act.scroll',
  handle_dialog: 'act.dialog',
  ask_user: 'act.ask',
  done: 'act.done',
  upload: 'act.upload',
  read_attachment: 'act.readAttachment',
  save_file: 'act.saveFile',
};

const ALLOWED: Record<string, MessageKey> = {
  user: 'act.allowedUser',
  'site-rule': 'act.allowedRule',
  auto: 'act.allowedAuto',
};

/** Typed values are masked in what the panel shows, as in the audit log. */
export function maskArgs(args: unknown): unknown {
  if (!args || typeof args !== 'object') return args;
  const out: Record<string, unknown> = { ...(args as Record<string, unknown>) };
  for (const key of ['value', 'text', 'promptText']) {
    if (typeof out[key] === 'string') out[key] = t('act.typedLength', { count: (out[key] as string).length });
  }
  if (Array.isArray(out.fields)) {
    out.fields = (out.fields as Array<Record<string, unknown>>).map(f => ({
      ...f,
      value: typeof f.value === 'string' ? t('act.typedLength', { count: f.value.length }) : f.value,
    }));
  }
  return out;
}

export function activityLine(row: ToolRow): ActivityLine {
  const args = (row.args ?? {}) as Record<string, unknown>;
  const result = row.result as LeanResult | undefined;
  const receipt = result?.receipt;
  // The receipt's target without its ref: "[a2] button «Send»" reads as "button «Send»".
  const target = (receipt?.target ?? '').replace(/^\[[^\]]*\]\s*/, '');
  const tags: string[] = [];
  const details: string[] = [];
  let label: string;
  if (row.tool === 'navigate') {
    const url = String(args.url ?? args.action ?? '');
    label = t('act.navigate', { url });
    // An address the agent wrote itself is marked as such.
    if (args.url) details.push(t('act.writtenByAgent'));
  } else if (row.tool === 'tabs') {
    const action = String(args.action ?? 'list');
    label =
      action === 'open'
        ? t('act.tabOpen', { url: String(args.url ?? '') })
        : action === 'close'
          ? t('act.tabClose', { tab: String(args.tabId ?? '') })
          : action === 'select'
            ? t('act.tabSelect', { tab: String(args.tabId ?? '') })
            : t('act.tabList');
    if (action === 'open' && args.url) details.push(t('act.writtenByAgent'));
  } else if (row.tool === 'fill_form') {
    const fields = Array.isArray(args.fields) ? args.fields.length : 0;
    label = t(
      result?.ok && result.data?.submitted === true && result.data.submission === 'verified'
        ? 'act.fillSubmit'
        : result?.ok
          ? 'act.fill'
          : 'act.fillAttempt',
      { count: fields },
    );
  } else if (row.tool === 'press') {
    label = t('act.press', { keys: String(args.keys ?? '') });
  } else if (row.tool === 'opened') {
    // The outline the loop sent with the user's message when the run began, without the page's title.
    label = t('act.snapshot');
  } else if (row.tool === 'read') {
    label = t(args.ref ? 'act.readElement' : args.offset ? 'act.readMore' : 'act.read');
  } else if (row.tool === 'find') {
    label = t('act.find', { what: String(args.name ?? args.text ?? args.role ?? '') });
  } else {
    label = t(LABELS[row.tool] ?? 'act.other', { target, tool: row.tool, title: result?.page?.title ?? '' });
  }
  if (receipt?.effect?.verdict === 'none') tags.push(t('act.noEffect'));
  if (receipt?.sensitive) {
    tags.push(receipt.allowedBy ? `${receipt.sensitive} · ${t(ALLOWED[receipt.allowedBy])}` : receipt.sensitive);
  } else if (receipt) {
    // For an action that was not classified, the requests the layer saw, as a plain detail.
    for (const signal of receipt.effect?.signals ?? []) {
      const request = /^request: (\w+) «([^»]*)»/.exec(signal);
      if (request && request[1] !== 'GET') details.push(t('act.observed', { method: request[1], path: request[2] }));
    }
  }
  // Downloads the page began are reported, not held: the file's name and where it came from.
  for (const d of receipt?.downloads ?? []) {
    let from = d.url;
    try {
      from = /^(blob|data):/.test(d.url) ? t('act.fromPage') : new URL(d.url).host;
    } catch {
      // keep the raw address
    }
    details.push(t('act.downloaded', { name: d.name, from }));
  }
  if (result?.error) tags.push(result.error.code);
  return { label, tags, details };
}

// Local, shareable diagnostics. Only allowlisted host metadata crosses this boundary.
export function taskSummary(
  state: Pick<PanelState, 'status' | 'reason' | 'tabs' | 'entries' | 'progress' | 'details'>,
  version: string,
) {
  const p = state.progress;
  const status = taskStatus(state);
  const pause = stopReason(state);
  const counts = new Map<string, number>();
  const lines: string[] = [];
  for (const entry of taskEntries(state)) {
    counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + 1);
    if (entry.kind === 'user' && entry.opened) lines.push('opened · initial observation');
    if (entry.kind !== 'assistant') continue;
    for (const row of entry.tools) {
      const action = safeAction(row);
      const code = action.error?.code;
      const effect = action.receipt?.effect;
      const check = action.receipt?.check;
      const approved = action.receipt?.allowedBy ?? action.allowedBy;
      lines.push(
        [
          action.tool === 'done' ? 'end request' : action.tool,
          action.tool === 'done' && action.status === 'done' ? 'accepted' : action.status,
          code,
          action.error?.delivered === 'unknown'
            ? 'delivery uncertain'
            : action.error?.delivered === false
              ? 'no input sent'
              : undefined,
          effect && ['none', 'changed', 'unattributable'].includes(effect) ? 'effect ' + effect : undefined,
          check && ['met', 'unmet', 'not_checked'].includes(check) ? 'check ' + check : undefined,
          approved && ['user', 'site-rule', 'auto'].includes(approved) ? 'allowed by ' + approved : undefined,
        ]
          .filter(Boolean)
          .join(' · '),
      );
    }
  }
  return [
    '# Mars task summary',
    'Mars ' + version,
    ...(runTag(state) ? ['Run · ' + runTag(state)] : []),
    'Status · ' + status,
    ...(pause !== status ? ['Reason · ' + pause] : []),
    'Tabs · ' + state.tabs.length,
    ...Array.from(counts, ([k, n]) => k + ' · ' + n),
    ...(p
      ? [
          'Checks met · ' + p.verified + ' · Pending · ' + p.pending,
          'Turns left · ' + (p.remaining ?? 'no fixed limit'),
        ]
      : []),
    '',
    '## Actions in this task',
    ...(lines.length ? lines.map((line, i) => i + 1 + '. ' + line) : ['No action rows were recorded.']),
    '',
    'Only action metadata is included. Prompts, page data, arguments, images, model text and private reasoning are omitted.',
  ].join('\n');
}
