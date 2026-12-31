import { describe, expect, it } from 'vitest';
import { APICallError } from 'ai';
import { ScriptedModel } from '../scripted';
import { backoffMs, DEFAULT_RETRY, sanitizeWellFormed, streamTurn } from '../stream';

const tools = {
  click: { description: 'Click', parameters: { type: 'object', properties: { ref: { type: 'string' } } } },
};

function apiError(status: number, body = '', headers: Record<string, string> = {}) {
  return new APICallError({
    message: `HTTP ${status}`,
    url: 'https://example.test',
    requestBodyValues: {},
    statusCode: status,
    responseBody: body,
    responseHeaders: headers,
  });
}

const noSleep = async () => undefined;

describe('streamTurn', () => {
  it('streams text and collects tool calls without running them', async () => {
    const scripted = new ScriptedModel([{ text: 'Clicking.', toolCalls: [{ name: 'click', input: { ref: 'e1' } }] }]);
    const deltas: string[] = [];
    const result = await streamTurn({
      chat: scripted.chat(),
      system: 'sys',
      messages: [{ role: 'user', content: 'go' }],
      tools,
      onTextDelta: d => deltas.push(d),
    });
    expect(result.text).toBe('Clicking.');
    expect(deltas.join('')).toBe('Clicking.');
    expect(result.toolCalls).toEqual([{ toolCallId: 'call_1', toolName: 'click', input: { ref: 'e1' } }]);
    expect(result.finish).toBe('tool-calls');
    expect(result.usage).toMatchObject({ input: 100, output: 10 });
    expect(scripted.calls[0].tools.map(t => t.name)).toEqual(['click']);
  });

  it('reports the output limit, so the loop can fail the calls of a cut reply', async () => {
    const scripted = new ScriptedModel([{ toolCalls: [{ name: 'click', input: { ref: 'e1' } }], finish: 'length' }]);
    const result = await streamTurn({
      chat: scripted.chat(),
      system: '',
      messages: [{ role: 'user', content: 'x' }],
      tools,
    });
    expect(result.finish).toBe('length');
  });

  it('marks a call to an unknown tool as invalid', async () => {
    const scripted = new ScriptedModel([{ toolCalls: [{ name: 'eval', input: { code: '1' } }] }]);
    const result = await streamTurn({
      chat: scripted.chat(),
      system: '',
      messages: [{ role: 'user', content: 'x' }],
      tools,
    });
    expect(result.toolCalls[0].toolName).toBe('eval');
    expect(result.toolCalls[0].invalid).toBeTruthy();
  });

  it('retries a rate limit and a server error, then succeeds', async () => {
    const scripted = new ScriptedModel([{ error: apiError(429) }, { error: apiError(503) }, { text: 'ok' }]);
    const result = await streamTurn({
      chat: scripted.chat(),
      system: '',
      messages: [{ role: 'user', content: 'x' }],
      sleep: noSleep,
    });
    expect(result.text).toBe('ok');
    expect(result.attempts).toBe(3);
  });

  it.each([120, 30])('respects a 429 cooldown of %i seconds within the agent retry budget', async seconds => {
    let now = 0;
    const sent: number[] = [];
    const scripted = new ScriptedModel(() => {
      sent.push(now);
      return now < seconds * 1000
        ? { error: apiError(429, 'Too many tokens per minute', { 'Retry-After': String(seconds - now / 1000) }) }
        : { text: 'ok' };
    });
    const result = await streamTurn({
      chat: scripted.chat(),
      system: '',
      messages: [{ role: 'user', content: 'x' }],
      retry: { attempts: 4, baseMs: 1500, maxMs: 30_000 },
      sleep: async ms => {
        now += ms;
      },
    });
    console.log('Cooldown seconds', seconds, 'virtual send times (ms)', sent, 'overflow', result.error?.overflow);
    expect(result.toolCalls).toEqual([]);
    if (seconds === 30) {
      expect(sent).toEqual([0, 30_000]);
      expect(result.text).toBe('ok');
    } else {
      expect(sent).toEqual([0]);
      expect(now).toBe(0);
      expect(result).toMatchObject({ finish: 'error', attempts: 1, error: { status: 429, overflow: false } });
      expect(result.error?.message).toContain('120 seconds');
    }
  });

  it('stops after 3 attempts', async () => {
    const scripted = new ScriptedModel(() => ({ error: apiError(500) }));
    const result = await streamTurn({
      chat: scripted.chat(),
      system: '',
      messages: [{ role: 'user', content: 'x' }],
      sleep: noSleep,
    });
    expect(result.finish).toBe('error');
    expect(result.attempts).toBe(3);
    expect(result.error?.status).toBe(500);
  });

  it('keeps status and cooldown guidance without exposing the SDK message or provider body', async () => {
    const failure = apiError(429, '{"detail":"MARKER_attachment"}', { 'retry-after': '7' });
    failure.message = 'MARKER_prompt synthetic-test';
    const scripted = new ScriptedModel([{ error: failure }]);
    const result = await streamTurn({
      chat: { ...scripted.chat(), spec: { ...scripted.chat().spec, apiKey: 'synthetic-test' } },
      system: '',
      messages: [{ role: 'user', content: 'MARKER_prompt' }],
      retry: { ...DEFAULT_RETRY, attempts: 1 },
      sleep: noSleep,
    });
    expect(result.error?.status).toBe(429);
    expect(JSON.stringify(result.error)).not.toMatch(/MARKER_|synthetic-test/);
    expect(result.error?.message).toMatch(/429.*7 seconds/);
    expect(scripted.calls).toHaveLength(1);
  });

  it('does not retry a client error, and detects an overflow', async () => {
    const scripted = new ScriptedModel([
      { error: apiError(400, '{"error":{"message":"prompt is too long: 210000 tokens"}}') },
    ]);
    const result = await streamTurn({
      chat: scripted.chat(),
      system: '',
      messages: [{ role: 'user', content: 'x' }],
      sleep: noSleep,
    });
    expect(result.attempts).toBe(1);
    expect(result.error?.overflow).toBe(true);
    expect(result.error?.message).not.toContain('210000');
  });

  it('ends the turn with the error once text has streamed, and runs no calls', async () => {
    const scripted = new ScriptedModel([{ text: 'partial', streamError: apiError(500) }]);
    const result = await streamTurn({
      chat: scripted.chat(),
      system: '',
      messages: [{ role: 'user', content: 'x' }],
      sleep: noSleep,
    });
    expect(result.text).toBe('partial');
    expect(result.finish).toBe('error');
    expect(result.attempts).toBe(1);
  });

  it('ends as aborted when the signal fires', async () => {
    const scripted = new ScriptedModel([{ text: 'slow', delayMs: 5000 }]);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    const result = await streamTurn({
      chat: scripted.chat(),
      system: '',
      messages: [{ role: 'user', content: 'x' }],
      signal: controller.signal,
    });
    expect(result.finish).toBe('aborted');
  });
});

describe('backoffMs', () => {
  it('honours Retry-After and grows exponentially with jitter otherwise', () => {
    expect(backoffMs(1, DEFAULT_RETRY, apiError(429, '', { 'retry-after': '2' }))).toBe(2000);
    expect(backoffMs(1, DEFAULT_RETRY, apiError(429, '', { 'Retry-After': '120' }))).toBe(120_000);
    expect(backoffMs(1, DEFAULT_RETRY, apiError(500), () => 0)).toBe(500);
    expect(backoffMs(2, DEFAULT_RETRY, apiError(500), () => 1)).toBe(2000);
  });
});

describe('the limit per local server', () => {
  it('settles a pre-cancelled local request without waiting for a busy slot', async () => {
    const held = Promise.withResolvers<void>();
    const scripted = new ScriptedModel(async () => {
      await held.promise;
      return { text: 'ok' };
    });
    const chat = scripted.chat({ kind: 'lmstudio', baseUrl: 'http://localhost:1234/v1', maxConcurrent: 1 });
    const send = (signal?: AbortSignal) =>
      streamTurn({ chat, signal, system: '', messages: [{ role: 'user', content: 'x' }] });
    const first = send();
    const cancelled = send(AbortSignal.abort());
    const beforeRelease = await Promise.race([
      cancelled.then(() => true),
      new Promise<boolean>(r => setImmediate(() => r(false))),
    ]);
    held.resolve();
    const [ok, stopped] = await Promise.all([first, cancelled]);
    console.log(
      'Stopped before slot release',
      beforeRelease,
      'attempts',
      stopped.attempts,
      'provider calls',
      scripted.calls.length,
    );
    expect(ok.text).toBe('ok');
    expect(beforeRelease).toBe(true);
    expect(stopped).toMatchObject({ finish: 'aborted', attempts: 0, toolCalls: [] });
    expect(scripted.calls).toHaveLength(1);
  });

  it('sends one request at a time to a server with one slot', async () => {
    let inFlight = 0;
    let max = 0;
    const scripted = new ScriptedModel(() => {
      inFlight++;
      max = Math.max(max, inFlight);
      return { text: 'ok', delayMs: 30 };
    });
    const chat = scripted.chat({ kind: 'ollama', baseUrl: 'http://localhost:11434', maxConcurrent: 1 });
    const runs = await Promise.all(
      [1, 2, 3].map(async () => {
        const r = await streamTurn({ chat, system: '', messages: [{ role: 'user', content: 'x' }] });
        inFlight--;
        return r;
      }),
    );
    expect(runs.every(r => r.text === 'ok')).toBe(true);
    expect(max).toBe(1);
  });

  it('keeps an ordinary link as text with tools enabled', async () => {
    const { ScriptedModel } = await import('../scripted');
    const text = 'Look at [example](https://example.invalid/)';
    const result = await streamTurn({
      chat: new ScriptedModel([{ text }]).chat(),
      system: 'Briefly answer',
      messages: [{ role: 'user', content: 'Reference?' }],
      tools: { navigate: { description: 'Open', parameters: { type: 'object' } } },
    });
    expect(result.text).toBe(text);
    expect(result.toolCalls).toEqual([]);
  });
});

describe('sanitizeWellFormed', () => {
  it('cleans lone surrogates to valid UTF-16 replacement characters', () => {
    const loneSurrogate = 'prefix \uD835 suffix';
    const cleaned = sanitizeWellFormed(loneSurrogate);
    expect(cleaned).toBe('prefix \uFFFD suffix');
    expect(JSON.stringify(cleaned)).not.toContain('\\ud835');

    // Deep object & array sanitization
    const nested = {
      role: 'user',
      content: [{ type: 'text', text: 'math: \uD835' }],
    };
    const cleanedNested = sanitizeWellFormed(nested);
    expect(cleanedNested.content[0].text).toBe('math: \uFFFD');
  });

  it('preserves paired surrogates unchanged', () => {
    const paired = 'Mathematical italic: \uD835\uDC5C\uD835\uDC5E\uD835\uDC52';
    expect(sanitizeWellFormed(paired)).toBe(paired);
  });
});
