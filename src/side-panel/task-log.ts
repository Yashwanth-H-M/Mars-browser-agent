// Public, local diagnostics are projections, never a copy of the agent's input or response.
import { CANVAS_HINT, ERROR_CODES, hintFor } from '@src/browser-control';
import { rows } from '@src/llm/catalogue';
import type { ToolRow } from '@src/ui/protocol';
import type { PanelState } from './state';

type LogState = Pick<PanelState, 'status' | 'details' | 'entries' | 'progress' | 'reason' | 'startedAt'>;
const tools = new Set(
  'snapshot find read screenshot click drag set fill_form type press hover scroll wait navigate tabs upload handle_dialog ask_user read_attachment save_file done'.split(
    ' ',
  ),
);
const one = (value: unknown, ...allowed: string[]) => allowed.find(v => v === value);
const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined);
const number = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : undefined);
const time = (v?: string) =>
  v && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) && Number.isFinite(Date.parse(v)) ? v : undefined;
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
const reference = (v: unknown) => (typeof v === 'string' && /^[a-z]{1,4}\d{1,7}$/.test(v) ? v : undefined);

export function taskStatus(state: Pick<LogState, 'status' | 'progress' | 'details'>) {
  if (state.status !== 'done') return state.status;
  if (state.details?.outcome === 'failed') return 'failed';
  if (state.progress?.pending || state.details?.outcome === 'partial') return 'partial';
  return 'done';
}

export function stopReason(state: LogState) {
  const p = state.progress;
  if (state.status === 'capped')
    return p?.remaining === 0 ? 'custom turn limit' : p?.idleRemaining === 0 ? 'no verified progress' : 'paused';
  if (state.status === 'failed' && /429|rate.limit/i.test(state.reason ?? '')) return 'provider rate limit';
  const cause = one(state.details?.diagnostics?.cause, 'guard_errors', 'guard_no_effect', 'context', 'provider', 'cut');
  if (cause) return cause;
  if (state.status === 'done' && p?.pending) return 'unverified actions';
  return taskStatus(state);
}

// A selector, title or accessibility name can contain page data. Keep only fixed syntax and known controls.
function target(value: unknown) {
  const t = record(value);
  if (t.selector !== undefined)
    return {
      selector:
        one(t.selector, 'canvas', 'button', 'input', 'select', 'textarea', 'button[title="Fill with Color"]') ??
        '[redacted]',
    };
  const ref = reference(t.ref);
  if (ref) return { ref };
  const x = number(t.x),
    y = number(t.y);
  if (x !== undefined && y !== undefined && x <= 65535 && y <= 65535) return { x, y };
  return undefined;
}

function safeArgs(tool: string, args: unknown) {
  const a = record(args);
  if (tool === 'done') return { requestedOutcome: one(a.outcome, 'success', 'partial', 'failed') };
  if (tool === 'drag')
    return {
      from: target(a.from),
      to: target(a.to),
      strokePoints: Array.isArray(a.stroke) ? a.stroke.length : undefined,
    };
  if (tool === 'fill_form')
    return {
      fields: Array.isArray(a.fields) ? a.fields.map(f => target(record(f).target)) : undefined,
      submit: target(a.submit),
    };
  if (
    tool === 'click' ||
    tool === 'hover' ||
    tool === 'set' ||
    tool === 'press' ||
    tool === 'scroll' ||
    tool === 'screenshot' ||
    tool === 'type'
  )
    return {
      target: target(a.target),
      ...(tool === 'set' ? { submit: bool(a.submit) } : {}),
      button: one(a.button, 'left', 'right', 'middle'),
      count: number(a.count),
    };
  return undefined;
}

function safeReceipt(value: unknown) {
  if (!value) return undefined;
  const r = record(value),
    effect = record(r.effect),
    check = record(r.postcondition);
  const targetRef = typeof r.target === 'string' ? reference(/^\[([^\]]+)\]/.exec(r.target)?.[1]) : undefined;
  return {
    targetRef,
    mechanism: one(r.mechanism, 'pointer', 'keyboard', 'insert-text', 'set-value', 'select-option', 'file-input'),
    dispatched: r.dispatched === 'unknown' ? 'unknown' : bool(r.dispatched),
    reachedTarget: bool(r.reachedTarget),
    effect: one(effect.verdict, 'changed', 'none', 'unattributable'),
    signalCount: Array.isArray(effect.signals) ? effect.signals.length : undefined,
    check: one(check.status, 'met', 'unmet', 'not_checked'),
    searchCheck: one(
      r.searchCheck,
      'verified',
      'no-navigation',
      'observation-unavailable',
      'scope-changed',
      'field-changed',
      'destination-mismatch',
    ),
    readback: one(
      check.detail,
      'the value could not be read back',
      'Drawing selection verified.',
      'Canvas pixels changed. Inspect the result.',
      'Pixels along the stroke changed. Verify the drawing with a fresh canvas screenshot.',
      'Drawing change not verified. Inspect before continuing.',
    ),
    navigation: one(record(r.navigation).kind, 'new-document', 'same-document'),
    confirmedByUser: bool(r.confirmedByUser),
    allowedBy: one(r.allowedBy, 'user', 'auto', 'site-rule'),
  };
}

export function safeAction(row: ToolRow) {
  const result = record(row.result),
    err = record(result.error),
    data = record(result.data);
  const blocked =
    row.status === 'failed' && result.ok === false && !result.receipt
      ? one(result.blockedBy, 'FIELD_UNVERIFIED', 'DELIVERY_UNKNOWN', 'PAGE_UNVERIFIED')
      : undefined;
  const code = ERROR_CODES.find(c => c === err.code);
  const delivered = bool(err.delivered) ?? 'unknown';
  return {
    tool: tools.has(row.tool) ? row.tool : 'unknown tool',
    status: one(row.status, 'running', 'waiting', 'skipped', 'failed', 'done'),
    finishedAt: time(row.finishedAt),
    args: safeArgs(row.tool, row.args),
    error: blocked
      ? {
          code: blocked,
          stage: 'before-dispatch',
          delivered: false,
          hint:
            blocked === 'FIELD_UNVERIFIED'
              ? 'Inspect the field and search destination. Do not resubmit.'
              : blocked === 'DELIVERY_UNKNOWN'
                ? 'Inspect the previous action before retrying. Its delivery is unknown.'
                : 'Verify the original page condition on the same tab before continuing.',
        }
      : code
        ? { code, delivered, hint: err.hint === CANVAS_HINT ? CANVAS_HINT : hintFor(code, delivered) }
        : err.code === 'INTERRUPTED'
          ? { code: 'INTERRUPTED', delivered }
          : undefined,
    receipt: safeReceipt(result.receipt),
    allowedBy: one(row.allowedBy, 'user', 'auto', 'site-rule'),
    fields: row.tool === 'fill_form' && Array.isArray(data.receipts) ? data.receipts.map(safeReceipt) : undefined,
    submission: one(data.submission, 'verified', 'not-dispatched', 'awaiting-check', 'unverified'),
  };
}

export function runTag(state: Pick<LogState, 'details'>) {
  const id = state.details?.runId;
  return id && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
    ? id.slice(0, 8)
    : undefined;
}
export function taskEntries({ entries, progress }: Pick<LogState, 'entries' | 'progress'>) {
  const start = entries.findLastIndex(e => e.kind === 'user' && (!progress?.goalId || progress.goalId === e.id));
  return start < 0 ? (progress?.goalId ? [] : entries) : entries.slice(start);
}
export function detailedLog(state: LogState, version: string) {
  const { progress: p, details } = state,
    context = details?.diagnostics;
  const task = taskEntries(state);
  const startedAt = time(state.startedAt),
    endedAt = time(details?.endedAt);
  const provider = one(
    details?.model?.provider,
    'anthropic',
    'openai',
    'gemini',
    'openai-compatible',
    'ollama',
    'lmstudio',
    'openrouter',
  );
  const modelRow = rows.find(r => r.id === details?.model?.modelRow)?.id;
  const turns = task.filter(e => e.kind === 'assistant');
  // The terminal summary has no model metadata. Never borrow a different run's model.
  const lastModel = turns.findLast(e => e.model && (!e.runStartedAt || e.runStartedAt === startedAt))?.model?.model;
  const mode =
    context?.mode === 'auto'
      ? 'Turbo'
      : context?.mode === 'ask'
        ? 'Agent'
        : context?.mode === 'chat'
          ? 'Chat'
          : 'unknown';
  return {
    schema: 1,
    exportedBy: version,
    scope: 'current task',
    status: taskStatus(state),
    stopReason: stopReason(state),
    latestRun: {
      runId: runTag(state),
      version: context?.version && /^\d+\.\d+\.\d+$/.test(context.version) ? context.version : undefined,
      mode,
      provider: provider ?? 'unknown',
      model:
        typeof lastModel === 'string' &&
        /^(?:gemini-\d(?:\.\d)?-(?:flash(?:-lite)?|pro)|gpt-\d(?:\.\d)?(?:-mini|-nano)?|claude-(?:opus|haiku|sonnet)-\d(?:-\d)?)$/.test(
          lastModel,
        )
          ? lastModel
          : rows.find(r => r.id === lastModel)?.id,
      modelFamily: modelRow ?? 'unknown',
      configuredTurnCap: context?.turnCap === null ? 'none' : number(context?.turnCap),
      startedAt,
      endedAt,
      durationMs: startedAt && endedAt ? number(Date.parse(endedAt) - Date.parse(startedAt)) : undefined,
    },
    checks: p
      ? {
          verified: number(p.verified),
          pending: number(p.pending),
          remainingTurns: p.remaining === null ? 'no fixed limit' : number(p.remaining),
          idleRemaining: number(p.idleRemaining),
        }
      : undefined,
    timeline: task.flatMap<Record<string, unknown>>((e, i) => {
      if (e.kind === 'user')
        return [{ event: i === 0 ? 'request' : 'follow-up', at: time(e.at), initialObservation: !!e.opened }];
      if (e.kind !== 'assistant') return [];
      return [
        {
          event: 'assistant',
          at: time(e.at),
          runStartedAt: time(e.runStartedAt),
          replyDurationMs: number(e.durationMs),
          actions: e.tools.map(safeAction),
        },
      ];
    }),
    note: 'Only safe metadata is included. A changed page or an accepted end request does not prove task success. Missing fields were unavailable or withheld.',
  };
}
