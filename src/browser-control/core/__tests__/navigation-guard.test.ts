import { describe, expect, it } from 'vitest';
import { NavigationGuard, SAFE_URL } from '../navigation-guard';
import type { CdpPort, FrameEvent, FrameRecord, TabAttachment, TopologyPort } from '../ports';
import { combinePolicies, isBlockedSite } from '../url-policy';
import { captureTier1 } from '../perception/capture';
import { assertDispatchScope } from '../interaction/resolve';
import { screenshot } from '../tools/observe';
import type { ToolContext } from '../controller';

function fakeTab() {
  const sent: Array<{ method: string; params?: object }> = [];
  const handlers = new Map<string, (params: unknown) => void>();
  let frameHandler: ((e: FrameEvent) => void) | null = null;
  const cdp: CdpPort = {
    tabId: 1,
    async send<T>(_s: string | undefined, method: string, params?: object) {
      sent.push({ method, params });
      return {} as T;
    },
    on(method, handler) {
      handlers.set(method, p => handler(p, undefined));
      return () => handlers.delete(method);
    },
  };
  const topology: TopologyPort = {
    mainFrameId: () => 'MAIN',
    frames: async () => [],
    onFrameEvent(handler) {
      frameHandler = handler;
      return () => (frameHandler = null);
    },
  };
  const attachment = { tabId: 1, cdp, topology } as unknown as TabAttachment;
  return {
    attachment,
    sent,
    pause: (url: string, frameId = 'MAIN', resourceType = 'Document') =>
      handlers.get('Fetch.requestPaused')!({
        requestId: `r-${url}`,
        request: { url, method: 'GET' },
        frameId,
        resourceType,
      }),
    commit: (url: string) => frameHandler!({ type: 'navigated', frameId: 'MAIN', url }),
  };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const denyCross = combinePolicies([{ allow: [], deny: ['denied.test'] }]);

describe('NavigationGuard', () => {
  it('enables document interception only while a list is configured', async () => {
    const tab = fakeTab();
    let lists = false;
    const guard = new NavigationGuard(tab.attachment, denyCross, () => lists);
    await guard.sync();
    expect(tab.sent).toEqual([]);
    lists = true;
    await guard.sync();
    expect(tab.sent[0]).toEqual({
      method: 'Fetch.enable',
      params: { patterns: [{ resourceType: 'Document', requestStage: 'Request' }] },
    });
    lists = false;
    await guard.sync();
    expect(tab.sent[1].method).toBe('Fetch.disable');
  });

  it('fails a denied main-frame document request with Aborted, so the page stays, and continues the rest', async () => {
    const tab = fakeTab();
    const guard = new NavigationGuard(tab.attachment, denyCross, () => true);
    tab.pause('https://ok.test/');
    tab.pause('https://denied.test/x');
    tab.pause('https://denied.test/frame', 'CHILD');
    await flush();
    expect(tab.sent.map(s => s.method)).toEqual([
      'Fetch.continueRequest',
      'Fetch.failRequest',
      'Fetch.continueRequest',
    ]);
    expect(tab.sent[1].params).toEqual({ requestId: 'r-https://denied.test/x', errorReason: 'Aborted' });
    expect(guard.drain().map(e => [e.layer, e.url])).toEqual([[3, 'https://denied.test/x']]);
    expect(guard.drain()).toEqual([]);
  });

  it('fails closed when the policy check throws', async () => {
    const tab = fakeTab();
    new NavigationGuard(
      tab.attachment,
      () => {
        throw new Error('broken');
      },
      () => true,
    );
    tab.pause('https://ok.test/');
    await flush();
    expect(tab.sent.map(s => s.method)).toEqual(['Fetch.failRequest']);
  });

  it('replaces a committed disallowed page with about:blank and reports it (layer 4)', async () => {
    const tab = fakeTab();
    const guard = new NavigationGuard(tab.attachment, denyCross, () => false);
    tab.commit('https://ok.test/');
    tab.commit('https://denied.test/restored-from-cache');
    await flush();
    expect(tab.sent).toEqual([{ method: 'Page.navigate', params: { url: SAFE_URL } }]);
    const [event] = guard.drain();
    expect(event.layer).toBe(4);
    expect(event.detail).toContain('was loaded although it is not allowed');
  });
});

describe('blocked embedded sites', () => {
  const blocked = ['private.test'];
  function page() {
    const records = [
      ['top', '', 'host.test'],
      ['private', 'top', 'private.test'],
      ['nested', 'private', 'nested.test'],
      ['sibling', 'top', 'public.test'],
    ].map(([frameId, parent, site]) => ({
      frameId,
      parentFrameId: parent || undefined,
      depth: parent ? 1 : 0,
      loaderId: 'd',
      url: 'https://' + site + '/',
    })) as FrameRecord[];
    const seen: string[] = [];
    const attachment = fakeTab().attachment;
    attachment.topology.frames = async () => records;
    attachment.cdp.send = (async (_s: unknown, method: string, args?: { frameId?: string }) => {
      if (method === 'DOM.getFrameOwner') return { backendNodeId: 10 };
      if (method === 'DOM.getBoxModel') return { model: { width: 200, height: 120 } };
      if (method === 'Accessibility.getFullAXTree') {
        seen.push(args!.frameId!);
        return { nodes: [] };
      }
      if (method === 'DOMSnapshot.captureSnapshot') seen.push('shared layout');
      return { cssLayoutViewport: { pageX: 0, pageY: 0 }, cssContentSize: { width: 1, height: 1 } };
    }) as CdpPort['send'];
    Object.assign(attachment, {
      page: {
        screenshot: async () => {
          seen.push('pixels');
          return { base64: 'PRIVATE_PIXELS', width: 1, height: 1 };
        },
      },
    });
    const tab = {
      tabId: 1,
      attachment,
      probe: { callGlobal: async () => ({ width: 1 }) },
      actionSeq: 0,
      last: {
        actionSeq: 0,
        at: Date.now(),
        loaders: records.map(r => [r.frameId, r.loaderId]),
        observation: { tree: [], unplaced: [] },
      },
    };
    const ctx = {
      tabId: 1,
      session: { urlPolicy: { blocked }, hasTab: () => true, checkTabSite: async () => {} },
      tab: () => tab,
      attach: async () => attachment,
    } as unknown as ToolContext;
    return { records, seen, ctx, attachment };
  }
  it('withholds blocked and descendant AX and shared layout while retaining allowed siblings', async () => {
    const { attachment, seen } = page();
    const capture = await captureTier1(1, attachment.cdp, attachment.topology, { enabledSessions: new Set() }, blocked);
    expect(seen.sort()).toEqual(['sibling', 'top']);
    expect(capture.frames.map(f => f.status)).toEqual(['captured', 'skipped', 'skipped', 'captured']);
    expect(JSON.stringify(capture)).not.toContain('private.test');
  });
  it('refuses a mixed screenshot even with a pre-block cache', async () => {
    const { ctx, seen } = page();
    await expect(screenshot(ctx, {} as Parameters<typeof screenshot>[1])).rejects.toMatchObject({
      code: 'URL_NOT_ALLOWED',
    });
    expect(seen).not.toContain('pixels');
  });
  it('refuses a retained target beneath a newly blocked ancestor, leaving siblings usable', async () => {
    const { ctx, attachment, records } = page();
    const check = (index: number) => assertDispatchScope(ctx, attachment, { frame: records[index], frames: records });
    await expect(check(2)).rejects.toMatchObject({ code: 'URL_NOT_ALLOWED' });
    await expect(check(3)).resolves.toBeUndefined();
  });
  it('intercepts a blocked child document without denying an allowed sibling', async () => {
    const tab = fakeTab();
    const guard = new NavigationGuard(
      tab.attachment,
      () => true,
      () => true,
      url => isBlockedSite(url, blocked),
    );
    tab.pause('https://private.test/', 'child');
    tab.pause('https://public.test/', 'sibling');
    await flush();
    expect(tab.sent.map(m => m.method)).toEqual(['Fetch.failRequest', 'Fetch.continueRequest']);
    guard.dispose();
  });
});
