import { readFileSync } from 'node:fs';
import { it, expect, vi } from 'vitest';

it('keeps fixtures on loopback and rejects credential delivery and foreign origins', async () => {
  const source = readFileSync(new URL('../../fixtures/server.mjs', import.meta.url), 'utf8');
  expect(/__live\/keys|API_KEY|NB_LIVE/.test(source)).toBe(false);
  expect(source).not.toContain("'access-control-allow-origin': '*'");
  expect(source).not.toContain("host: '::'");
  // Only the request handler is invoked. No listener, network, or live-provider mode.
  const fixturePath = '../../fixtures/server.mjs';
  const { handle, LOOPBACK } = await import(fixturePath);
  expect(LOOPBACK).toEqual(['127.0.0.1', '::1']);
  const request = async (url: string, origin?: string, host = 'localhost:8787') => {
    const res = { writeHead: vi.fn(), setHeader: vi.fn(), end: vi.fn() };
    await handle({ url, method: 'GET', headers: { host, origin }, socket: { localPort: 8787 } }, res);
    return {
      status: res.writeHead.mock.calls[0][0],
      headers: res.setHeader.mock.calls,
      body: res.end.mock.calls[0][0],
    };
  };
  vi.stubEnv('OPENAI_API_KEY', 'synthetic-fixture-marker');
  try {
    const retired = await request('/__live/keys');
    expect(retired.status).toBe(404);
    expect(retired.body).not.toContain('synthetic-fixture-marker');
    expect(await request('/__requests', 'https://outside.test')).toMatchObject({ status: 403, headers: [] });
    expect((await request('/__requests', undefined, 'other.test:8787')).status).toBe(403);
    expect((await request('/__requests', 'http://localhost:8788')).status).toBe(403);
    expect(await request('/__requests', 'http://127.0.0.1:8787', '[::1]:8787')).toMatchObject({
      status: 200,
      headers: [['access-control-allow-origin', 'http://127.0.0.1:8787']],
    });
  } finally {
    vi.unstubAllEnvs();
  }
});
