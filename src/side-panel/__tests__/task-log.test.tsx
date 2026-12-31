import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { INITIAL, reduce, type PanelState } from '../state';
import { taskSummary } from '../activity-label';
import { detailedLog, safeAction, taskStatus } from '../task-log';
import { TaskDownloads } from '../TaskDownloads';

const at = '2026-12-26T10:00:00.000Z',
  end = '2026-12-26T10:01:37.000Z';
const secret = 'PRIVATE_MARKER';
function fixture(): PanelState {
  return {
    ...INITIAL,
    conversationId: 'test',
    status: 'done',
    reason: secret,
    startedAt: at,
    details: {
      diagnostics: { mode: 'auto', version: '0.12.16', turnCap: null },
      model: { provider: 'gemini', modelRow: 'gemini-3' },
      outcome: 'partial',
      endedAt: end,
    },
    progress: { version: 1, goalId: 'u', verified: 0, pending: 1, acted: true, remaining: null, sources: [] },
    entries: [
      { id: 'u0', kind: 'user', text: secret, at },
      {
        id: 'a0',
        kind: 'assistant',
        text: secret,
        at,
        tools: [{ toolCallId: 'old', tool: 'navigate', args: {}, status: 'done' }],
      },
      {
        id: 'u',
        kind: 'user',
        text: secret,
        at,
        opened: true,
        attachments: [{ id: 'f', name: secret, mimeType: 'image/png', size: 14 }],
      },
      {
        id: 'a',
        kind: 'assistant',
        text: secret,
        reasoningText: secret,
        at,
        model: { providerId: secret, destination: secret, model: 'gemini-3.5-flash-lite' },
        tools: [
          {
            tool: 'click',
            status: 'failed',
            toolCallId: '1',
            args: { target: { x: 35, y: 74 }, intent: secret },
            result: { error: { code: 'CAPABILITY_DISABLED', delivered: false, message: secret, hint: secret } },
          },
          {
            tool: 'click',
            status: 'failed',
            toolCallId: '2',
            args: { target: { selector: 'button[title="Fill with Color"]' } },
          },
          {
            tool: 'set',
            status: 'failed',
            toolCallId: secret,
            args: { target: { selector: 'input[value="' + secret + '"]' }, value: secret },
            text: secret,
            thumbnail: secret,
            result: {
              page: { url: 'https://example.org/?token=' + secret },
              data: { value: secret },
              error: { code: secret, hint: secret },
            },
          },
          {
            tool: 'click',
            status: 'done',
            toolCallId: '3',
            args: { target: { ref: 'c9' } },
            finishedAt: end,
            result: {
              receipt: {
                target: '[c9] ' + secret,
                dispatched: true,
                reachedTarget: true,
                allowedBy: 'user',
                confirmedByUser: true,
                effect: { verdict: 'changed', signals: [secret] },
                postcondition: { status: 'unmet', detail: secret },
              },
            },
          },
          { tool: 'done', status: 'done', toolCallId: '4', args: { outcome: 'partial', summary: secret } },
        ],
      },
      { kind: 'assistant', id: 'final', text: secret, at: end, tools: [] },
    ],
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
it('downloads only the current task on explicit click and excludes private text, selectors, keys, page data, and images', async () => {
  const state = fixture();
  const markup = renderToStaticMarkup(<TaskDownloads state={state} />);
  expect(markup).toContain('Incomplete');
  expect(markup).toContain('Download detailed logs');
  expect(markup).toContain('Save summary');
  vi.useFakeTimers();
  const anchor = { download: '', click: vi.fn() };
  vi.stubGlobal('chrome', { runtime: { getManifest: () => ({ version: '0.12.16' }) } });
  vi.stubGlobal('document', { createElement: () => anchor });
  const blob = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const actions = TaskDownloads({ state }).props.children as Array<{ props: { onClick: () => void } }>;
  expect(blob).not.toHaveBeenCalled();
  actions.at(-1)!.props.onClick();
  expect(anchor.click).toHaveBeenCalledOnce();
  expect(anchor.download).toBe('mars-task-log.json');
  const file = blob.mock.calls[0]![0] as Blob;
  const raw = await file.text();
  expect(raw).not.toContain(secret);
  expect(raw).not.toContain('navigate');
  const json = JSON.parse(raw);
  expect(json).toMatchObject({
    status: 'partial',
    stopReason: 'unverified actions',
    checks: { pending: 1, verified: 0 },
    latestRun: {
      mode: 'Turbo',
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      configuredTurnCap: 'none',
      durationMs: 97000,
    },
  });
  expect(json.timeline[1].actions).toMatchObject([
    {
      args: { target: { x: 35, y: 74 } },
      error: { code: 'CAPABILITY_DISABLED', delivered: false, hint: expect.any(String) },
    },
    { args: { target: { selector: 'button[title="Fill with Color"]' } } },
    { args: { target: { selector: '[redacted]' } } },
    {
      args: { target: { ref: 'c9' } },
      finishedAt: end,
      receipt: { allowedBy: 'user', dispatched: true, reachedTarget: true, effect: 'changed', check: 'unmet' },
    },
    { args: { requestedOutcome: 'partial' } },
  ]);
  expect(taskSummary(state, '0.12.16')).toContain('Status · partial');
  vi.runAllTimers();
});
it('honors unresolved checks even in legacy runs and carries the actual outcome across status and snapshot events', () => {
  const state = fixture();
  expect(taskStatus({ ...state, details: undefined })).toBe('partial');
  state.progress!.pending = 0;
  const event = { seq: 1, status: 'done', conversationId: 'test', details: state.details } as const;
  const updated = reduce({ ...state, details: undefined }, { ...event, type: 'run_status' });
  expect(taskStatus(updated)).toBe('partial');
  const snapshot = reduce(INITIAL, {
    ...event,
    conversationId: null,
    type: 'snapshot',
    conversation: null,
    entries: [],
    queue: [],
    prompts: [],
  });
  expect(taskStatus(snapshot)).toBe('partial');
  expect(taskStatus({ ...state, details: { outcome: 'success' } })).toBe('done');
  state.progress!.goalId = 'missing';
  expect(detailedLog(state, '0.12.16').timeline).toEqual([]);
});

it('exports host refusals and search checks without leaking inputs or inventing dispatch', () => {
  const row = {
    tool: 'click',
    toolCallId: 'c',
    status: 'failed' as const,
    args: { target: { ref: 'c265' }, intent: secret },
    text: secret,
  };
  const blocked = safeAction({ ...row, result: { ok: false, blockedBy: 'FIELD_UNVERIFIED' } });
  expect(blocked.error).toMatchObject({
    code: 'FIELD_UNVERIFIED',
    stage: 'before-dispatch',
    delivered: false,
    hint: expect.any(String),
  });
  expect(blocked.receipt).toBeUndefined();
  const field = safeAction({
    ...row,
    tool: 'set',
    status: 'done',
    args: { value: secret, submit: true },
    result: {
      receipt: {
        searchCheck: 'destination-mismatch',
        postcondition: { detail: secret },
        navigation: { url: 'https://x/?q=' + secret },
      },
    },
  });
  expect(field).toMatchObject({ args: { submit: true }, receipt: { searchCheck: 'destination-mismatch' } });
  expect(
    JSON.stringify([
      blocked,
      field,
      safeAction({ ...row, result: { blockedBy: secret, receipt: { searchCheck: secret } } }),
    ]),
  ).not.toContain(secret);
});

it('shows one host run tag with the same task boundaries in the panel and both exports', () => {
  const state = fixture();
  state.details = { ...state.details, runId: 'c842caf1-2000-4055-abcf-bfe8d3fa71eb' };
  const summary = taskSummary(state, '0.12.22');
  expect(summary).not.toContain('navigate');
  expect(summary).toContain('c842caf1');
  expect(detailedLog(state, '0.12.22').latestRun.runId).toBe('c842caf1');
  expect(renderToStaticMarkup(<TaskDownloads state={state} />)).toContain('c842caf1');
  state.details.runId = secret;
  expect(JSON.stringify(detailedLog(state, '0.12.22'))).not.toContain(secret);
  state.progress!.goalId = 'missing';
  expect(taskSummary(state, '0.12.22')).not.toContain('CAPABILITY_DISABLED');
});
