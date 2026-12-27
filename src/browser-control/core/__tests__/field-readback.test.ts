import { afterEach, expect, it, vi } from 'vitest';
import type { ToolContext } from '../controller';
import { fillForm } from '../tools/fill';
import * as fields from '../tools/text';
import * as actions from '../tools/act';

afterEach(() => vi.restoreAllMocks());

it('rejects truncated, missing or extended values even when they share a long prefix', () => {
  const wanted = 'A value longer than thirty characters';
  for (const got of ['', wanted.slice(0, 10), wanted + ' more', ' ' + wanted])
    expect(fields.readBack(wanted, got, false)?.status).toBe('unmet');
  expect(fields.readBack('a\nb', 'a\r\nb', false)?.status).toBe('met');
  expect(fields.readBack(wanted, '', true)?.detail).not.toContain(wanted);
});

it('stops at an unverified field before the next write or submit', async () => {
  const set = vi.spyOn(fields, 'set').mockResolvedValue({
    receipt: {
      action: 'set',
      mechanism: 'insert-text',
      dispatched: true,
      effect: { verdict: 'changed', signals: [] },
      postcondition: { status: 'unmet' },
    },
  });
  const click = vi.spyOn(actions, 'click').mockRejectedValue(new Error('unexpected submit'));
  const ctx = {} as ToolContext;
  await expect(
    fillForm(ctx, {
      fields: [
        { target: { ref: 'e1' }, value: 'first' },
        { target: { ref: 'e2' }, value: 'second' },
      ],
      submit: { ref: 'e3' },
    }),
  ).rejects.toMatchObject({ code: 'STATE_UNCHANGED', delivered: true });
  expect(set).toHaveBeenCalledTimes(1);
  expect(click).not.toHaveBeenCalled();
});

it.each(['no-op', 'unrelated', 'pre-existing', 'matched', 'fields only'])(
  'requires submission evidence for fill_form (%s)',
  async scenario => {
    const field = {
      action: 'set',
      mechanism: 'insert-text',
      dispatched: true,
      effect: { verdict: 'changed', signals: [] },
      postcondition: { status: 'met' },
    } as const;
    vi.spyOn(fields, 'set').mockResolvedValue({ receipt: { ...field, effect: { verdict: 'changed', signals: [] } } });
    const met = scenario === 'matched' || scenario === 'pre-existing';
    const click = vi.spyOn(actions, 'click').mockResolvedValue({
      receipt: {
        action: 'click',
        mechanism: 'pointer',
        dispatched: true,
        reachedTarget: true,
        effect: { verdict: scenario === 'no-op' ? 'none' : 'changed', signals: [] },
        ...(met ? { postcondition: { status: 'met' as const } } : {}),
      },
    });
    const ctx = {
      attach: async () => ({ topology: { frames: async () => [{}] } }),
      tab: () => ({ probe: { callGlobal: async () => scenario === 'pre-existing' } }),
    } as unknown as ToolContext;
    const out = await fillForm(ctx, {
      fields: [{ target: { ref: 'e1' }, value: 'draft' }],
      observe: 'none',
      ...(scenario !== 'fields only' ? { submit: { ref: 'e2' } } : {}),
      ...(met ? { expect: { text: 'Draft received' } } : {}),
    });
    expect(click).toHaveBeenCalledTimes(scenario === 'fields only' ? 0 : 1);
    expect(out.data).toMatchObject({ submitted: scenario === 'matched' });
    if (scenario !== 'matched' && scenario !== 'fields only')
      expect(out.lines?.join(' ')).toMatch(/submission unverified/i);
  },
);
