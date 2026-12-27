import { describe, expect, it, vi } from 'vitest';
import type { ToolContext } from '../controller';
import { assertJudged, confirmGate, type GateInput } from '../interaction/gate';
import { handleDialog } from '../tools/dialog';
import type { FormFacts } from '../../probe';
import { classify, enterSubmits } from '../interaction/classify';

const plain: FormFacts = {
  tag: 'button',
  type: 'button',
  classes: '',
  isLink: false,
  submitter: false,
  field: false,
  form: null,
  money: '',
  textEntry: false,
  searchField: false,
};
const form = (over: Partial<NonNullable<FormFacts['form']>> = {}): NonNullable<FormFacts['form']> => ({
  method: 'post',
  action: 'https://shop.test/order',
  search: false,
  fields: 2,
  blockingFields: 2,
  hasSubmitButton: true,
  defaultButton: { name: 'Save', disabled: false },
  ...over,
});
const activate = (name: string, facts: Partial<FormFacts> = {}) =>
  classify({ mode: 'activate', name, role: 'button', facts: { ...plain, ...facts } }).category;
const enter = (facts: Partial<FormFacts>) =>
  classify({
    mode: 'enter',
    name: 'Field',
    role: 'textbox',
    facts: { ...plain, tag: 'input', type: 'text', field: true, ...facts },
  }).category;

describe('unknown activation authority', () => {
  function setup() {
    const url = 'https://example.test/';
    const frame = { url } as GateInput['frame'];
    const input: GateInput & { mode: 'activate' } = {
      action: 'click',
      mode: 'activate',
      objectId: 'b',
      role: 'button',
      frame,
      name: 'Archivieren',
      description: 'button Archivieren',
    };
    const facts = { ...plain };
    const tab = {
      tabId: 1,
      secrets: new Set(),
      pending: [],
      actionSeq: 0,
      dialog: { type: 'confirm', message: 'Archivieren?', hasBrowserHandler: true },
      probe: {
        call: async (_frame: unknown, _node: unknown, method: string) =>
          method === 'formFacts' ? facts : facts.isLink ? { kind: 'link', url: url + 'docs', method: 'GET' } : null,
      },
    };
    const confirm = vi.fn(async () => 'decline');
    const dispatch = vi.fn();
    const decideWrite = vi.fn(async () => ({ decision: 'ask', canRemember: false }));
    const ctx = {
      tab: () => tab,
      session: {
        handover: true,
        confirmPolicy: 'sensitive',
        config: { confirmTimeoutMs: 1000 },
        decideWrite,
        rememberedSubmitOrigins: new Set([new URL(url).origin]),
      },
      controller: { host: { tabs: { get: async () => ({ url }) }, prompt: { confirm } }, audit: () => {} },
      attach: async () => ({
        cdp: {
          on: () => () => {},
          send: async () => {
            dispatch();
            throw new Error('synthetic dispatch');
          },
        },
      }),
    } as unknown as ToolContext;
    const click = async () => {
      const gate = await confirmGate(ctx, input);
      await assertJudged(ctx, input, gate, 'click');
      dispatch();
      return gate;
    };
    return { input, ctx, facts, dispatch, confirm, decideWrite, click };
  }
  it('does not dispatch an unrecognized localized control without a one-time approval', async () => {
    const s = setup();
    const result = await s.click().catch(e => e);
    expect(s.dispatch).not.toHaveBeenCalled();
    expect(result).toMatchObject({ code: 'USER_DECLINED' });
    expect(s.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ canRemember: false, category: 'action' }),
      expect.anything(),
    );
    s.confirm.mockResolvedValue('approve');
    const gate = await s.click();
    expect(gate).toMatchObject({ prompted: true, allowedBy: 'user' });
    expect(s.dispatch).toHaveBeenCalledTimes(1);
    await expect(assertJudged(s.ctx, { ...s.input, name: 'Anderes Ziel' }, gate, 'click')).rejects.toMatchObject({
      code: 'TARGET_CHANGED',
    });
  });
  it('keeps an observed web link routine but rechecks its conversion to a button', async () => {
    const s = setup();
    Object.assign(s.input, { name: 'Docs', role: 'link' });
    Object.assign(s.facts, { tag: 'a', isLink: true });
    const gate = await s.click();
    expect(s.confirm).not.toHaveBeenCalled();
    expect(s.dispatch).toHaveBeenCalledTimes(1);
    Object.assign(s.facts, plain);
    await expect(assertJudged(s.ctx, s.input, gate, 'click')).rejects.toMatchObject({ code: 'TARGET_CHANGED' });
  });
  it('keeps classified submissions under the host policy and hands off payment', async () => {
    const s = setup();
    s.input.name = 'Publish';
    await expect(s.click()).rejects.toMatchObject({ code: 'USER_DECLINED' });
    expect(s.decideWrite).toHaveBeenCalledTimes(1);
    s.input.name = 'Pay now';
    await expect(s.click()).rejects.toMatchObject({ code: 'USER_STEP' });
    expect(s.dispatch).not.toHaveBeenCalled();
  });
  it('leaves accepting a page confirmation to the user before sending any browser command', async () => {
    const s = setup();
    const result = await handleDialog(s.ctx, { accept: true, observe: 'none' }).catch(e => e);
    expect(s.dispatch).not.toHaveBeenCalled();
    expect(result).toMatchObject({ code: 'USER_STEP' });
  });
});

describe('sensitivity classifier', () => {
  it('classifies payment, deletion and submission vocabulary, pay first', () => {
    expect(activate('Pay now')).toBe('pay');
    expect(activate('Place order')).toBe('pay');
    expect(activate('Checkout')).toBe('pay');
    expect(activate('立即购买')).toBe('pay');
    expect(activate('结账')).toBe('pay');
    expect(activate('Top up')).toBe('pay');
    expect(activate('Delete')).toBe('delete');
    expect(activate('Cancel subscription')).toBe('delete');
    expect(activate('Remove item')).toBe('delete');
    expect(activate('Publish')).toBe('submit');
    expect(activate('Send message')).toBe('submit');
    expect(activate('Show details')).toBeNull();
    expect(activate('Cancel')).toBeNull();
  });

  it('treats a generic confirm label next to a money amount as pay', () => {
    expect(activate('Confirm', { money: '$49.00' })).toBe('pay');
    expect(activate('Confirm')).toBe('submit');
    expect(activate('OK', { money: '¥1,280' })).toBe('pay');
  });

  it('classifies by class or test ID when the name is neutral', () => {
    expect(activate('', { classes: 'btn btn-delete' })).toBe('delete');
    expect(activate('🗑', { classes: 'icon trash-button' })).toBe('delete');
    expect(activate('Edit', { classes: 'deleted-items-link' })).toBeNull();
  });

  it('counts a submit button only with a form owner, and not for a search form', () => {
    expect(activate('Continue', { submitter: true, form: form() })).toBe('submit');
    // A typeless <button> outside any form: no form owner, so not submit by type alone.
    expect(activate('Continue', { submitter: false, form: null })).toBeNull();
    expect(activate('Go', { submitter: true, form: form({ search: true }) })).toBeNull();
  });

  it('follows implicit submission for Enter in a field', () => {
    // A default button that is not disabled submits, and its name decides the category.
    expect(enter({ form: form({ defaultButton: { name: 'Place order', disabled: false } }) })).toBe('pay');
    expect(enter({ form: form({ defaultButton: { name: 'Delete account', disabled: false } }) })).toBe('delete');
    expect(enter({ form: form() })).toBe('submit');
    // A disabled default button: Enter does not submit.
    expect(enter({ form: form({ defaultButton: { name: 'Save', disabled: true } }) })).toBeNull();
    // No submit button and one blocking field: Enter submits; two blocking fields: it does not.
    expect(enter({ form: form({ hasSubmitButton: false, defaultButton: null, blockingFields: 1, fields: 1 }) })).toBe(
      'submit',
    );
    expect(enter({ form: form({ hasSubmitButton: false, defaultButton: null, blockingFields: 2 }) })).toBeNull();
    // A single-field POST form is not a search form; a search form is exempt from submit only.
    expect(
      enter({
        form: form({ hasSubmitButton: false, defaultButton: null, blockingFields: 1, fields: 1, method: 'post' }),
      }),
    ).toBe('submit');
    expect(enter({ form: form({ search: true }) })).toBeNull();
    expect(enter({ form: form({ search: true, defaultButton: { name: 'Pay now', disabled: false } }) })).toBe('pay');
    expect(enter({ form: form({ search: true, defaultButton: { name: 'Delete all', disabled: false } }) })).toBe(
      'delete',
    );
    expect(
      enter({ money: '$15.00', form: form({ search: true, defaultButton: { name: 'Confirm', disabled: false } }) }),
    ).toBe('pay');
    // The accessible name (aria-labelledby) counts as well as the probe's approximation of it.
    expect(
      enter({
        form: form({ search: true, defaultButton: { name: 'Continue', accessibleName: 'Pay now', disabled: false } }),
      }),
    ).toBe('pay');
    expect(
      enter({ form: form({ defaultButton: { name: 'Delete', accessibleName: 'Continue', disabled: false } }) }),
    ).toBe('delete');
    expect(enter({ form: null })).toBeNull();
  });

  it('exposes the implicit-submission rule', () => {
    expect(
      enterSubmits({ ...plain, form: form({ hasSubmitButton: false, defaultButton: null, blockingFields: 0 }) }),
    ).toBe(true);
    expect(enterSubmits({ ...plain, form: null })).toBe(false);
  });
});

describe('enrichments', () => {
  const field: FormFacts = { ...plain, tag: 'textarea', type: 'textarea', textEntry: true };

  it('item 3: access vocabulary is grant, and an affirmative label on a consent page', () => {
    expect(classify({ mode: 'activate', name: 'Authorize', role: 'button', facts: plain }).category).toBe('grant');
    expect(classify({ mode: 'activate', name: '授权', role: 'button', facts: plain }).category).toBe('grant');
    expect(
      classify({
        mode: 'activate',
        name: 'Allow',
        role: 'button',
        facts: plain,
        url: 'https://acct.example/oauth/consent?x',
      }).category,
    ).toBe('grant');
    // A cookie banner's "Allow" elsewhere is not.
    expect(
      classify({ mode: 'activate', name: 'Allow', role: 'button', facts: plain, url: 'https://shop.example/' })
        .category,
    ).toBe(null);
  });

  it('item 3: a consent form submit button is grant, before submit', () => {
    const facts = { ...plain, submitter: true, form: form() };
    expect(
      classify({ mode: 'activate', name: 'Continue', role: 'button', facts, url: 'https://id.example/authorize' })
        .category,
    ).toBe('grant');
  });

  it('item 6: Enter in a text field with no form sends, unless it is a search field', () => {
    expect(classify({ mode: 'enter', name: 'Message', role: 'textbox', facts: field }).category).toBe('submit');
    expect(
      classify({ mode: 'enter', name: 'Search', role: 'searchbox', facts: { ...field, searchField: true } }).category,
    ).toBe(null);
    expect(classify({ mode: 'enter', name: 'Price', role: 'slider', facts: plain }).category).toBe(null);
  });

  it('item 7: "save" and "update" are submission vocabulary', () => {
    expect(classify({ mode: 'activate', name: 'Save changes', role: 'button', facts: plain }).category).toBe('submit');
    expect(classify({ mode: 'activate', name: 'Update profile', role: 'button', facts: plain }).category).toBe(
      'submit',
    );
    expect(classify({ mode: 'activate', name: '保存', role: 'button', facts: plain }).category).toBe('submit');
  });

  it('"create", "approve" and "reject" are submission vocabulary', () => {
    expect(activate('Create')).toBe('submit');
    expect(activate('Create issue')).toBe('submit');
    expect(activate('Approve')).toBe('submit');
    expect(activate('Reject')).toBe('submit');
    expect(activate('Reject all changes')).toBe('submit');
    expect(activate('创建')).toBe('submit');
    expect(activate('批准')).toBe('submit');
    expect(activate('驳回')).toBe('submit');
    expect(activate('Recreate')).toBeNull();
    // On a consent page, "Approve" is still a grant.
    expect(
      classify({ mode: 'activate', name: 'Approve', role: 'button', facts: plain, url: 'https://id.example/oauth' })
        .category,
    ).toBe('grant');
  });

  it("a cookie banner's refusal is not a write", () => {
    expect(activate('Reject all')).toBeNull();
    expect(activate('Reject All')).toBeNull();
    expect(activate('Reject cookies')).toBeNull();
    expect(activate('Reject non-essential cookies')).toBeNull();
    expect(activate('拒绝所有')).toBeNull();
    expect(activate('拒绝 Cookie')).toBeNull();
    // Only the word list is set aside: a refusal that submits its form still asks.
    expect(activate('Reject all', { submitter: true, form: form() })).toBe('submit');
  });

  it('Enter in a form whose default button is "Create" submits it', () => {
    expect(enter({ form: form({ defaultButton: { name: 'Create', disabled: false } }) })).toBe('submit');
  });
});
