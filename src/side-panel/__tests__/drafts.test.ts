import { it, expect } from 'vitest';
import { INITIAL, reduce } from '../state';
const file = { id: 'draft-a', name: 'marker.txt', mimeType: 'text/plain', size: 3 };
const selection = {
  type: 'selection' as const,
  conversationId: 'a',
  seq: 0,
  text: 'only in A',
  url: 'https://a.test',
  title: 'A',
};

it('isolates drafts and refuses delayed selections, screenshots and queue returns from other threads', () => {
  const a = reduce(INITIAL, { type: 'bound', conversationId: 'a', seq: 0 });
  const first = reduce(reduce(a, selection), {
    type: 'attached',
    conversationId: 'a',
    seq: 0,
    ref: file,
    draftId: a.draftId,
  });
  expect(first.attached[0].ref).toEqual(file);
  expect(first.selections).toHaveLength(1);
  const b = reduce(first, { type: 'bound', conversationId: 'b', seq: 0 });
  expect.soft(b.draftId).not.toBe(first.draftId);
  expect(b.attached).toEqual([]);
  expect(b.selections).toEqual([]);
  expect.soft(reduce(b, selection)).toBe(b);
  expect.soft(reduce(b, { type: 'attached', conversationId: 'a', seq: 0, ref: file, draftId: a.draftId })).toBe(b);
  expect.soft(reduce(b, { type: 'queue', conversationId: 'a', seq: 0, items: [], returned: [] })).toBe(b);
  const back = reduce(b, { type: 'bound', conversationId: 'a', seq: 0 });
  expect
    .soft(reduce(back, { type: 'attached', conversationId: 'a', seq: 0, ref: file, draftId: a.draftId }))
    .toBe(back);
  expect(reduce(back, selection).selections).toHaveLength(1);
});
