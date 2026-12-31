import { isBlockedSite } from '@src/browser-control';
import type { ScreenshotData } from '@src/browser-control';
import type { ChatPage } from '@src/agent/run';
import { controllerReady } from './layer';
import type { Permissions } from './permissions';

// A passive, single-turn view. Never give Chat a live agent session or model-callable tools.
export async function captureChatPage(
  tabId: number | null | undefined,
  permissions: Permissions,
  vision: boolean,
  contextWindow: number,
  signal: AbortSignal,
): Promise<ChatPage | undefined> {
  if (tabId == null || signal.aborted) return;
  try {
    const check = async () => {
      await permissions.ready();
      const [tab, frame] = await Promise.all([
        chrome.tabs.get(tabId),
        chrome.webNavigation.getFrame({ tabId, frameId: 0 }),
      ]);
      if (
        signal.aborted ||
        !tab.active ||
        tab.id !== tabId ||
        !tab.url ||
        tab.pendingUrl ||
        !frame?.documentId ||
        frame.url !== tab.url ||
        frame.documentLifecycle !== 'active' ||
        frame.errorOccurred ||
        !/^https?:\/\//i.test(tab.url) ||
        isBlockedSite(tab.url, permissions.blockedSites())
      )
        return;
      return { url: tab.url, title: tab.title, doc: frame.documentId };
    };
    const page = await check();
    if (!page) return;
    const unchanged = async () => {
      const latest = await check();
      return latest?.doc === page.doc && latest.url === page.url;
    };
    const controller = await controllerReady;
    if (signal.aborted || controller.sessions().some(s => s.hasTab(tabId)) || controller.tabState(tabId).detachedByUser)
      return;
    const session = controller.createSession({
      handover: true,
      capabilities: [],
      boundary: { labels: ['[Mars note', 'browser-state', 'agent-notes', 'custom-instructions'] },
      urlPolicy: { allow: [], deny: [], blocked: permissions.blockedSites() },
    });
    let result: ChatPage;
    try {
      session.shareTab(tabId);
      const maxChars = Math.max(500, Math.min(32000, Math.floor(contextWindow * 1.5)));
      const read = await session.call('read', { tabId, format: 'markdown', maxChars }, { signal });
      const data = read.data as { content?: string; remaining?: number } | undefined;
      if (!read.ok || typeof data?.content !== 'string' || !(await unchanged())) return;
      const url = new URL(page.url);
      const text = session.wrap(
        [
          'Current page',
          page.title?.slice(0, 400),
          url.origin + url.pathname,
          data.content.replace(/(https?:\/\/[^\s?#)]+)[?#][^\s)]*/gi, '$1'),
          data.remaining ? '[Page excerpt truncated]' : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );
      result = { text };
      if (vision && !signal.aborted) {
        const shot = await session.call('screenshot', { tabId, fullPage: false }, { signal }).catch(() => undefined);
        const image = shot?.data as ScreenshotData | undefined;
        if (shot?.ok && image?.base64 && image.base64.length <= 8000000)
          result.image = { base64: image.base64, mimeType: image.mimeType };
      }
    } finally {
      await controller.closeSession(session);
    }
    return (await unchanged()) ? result : undefined;
  } catch {
    // Browser-internal pages, restricted tabs and capture failures fall back to conversation only.
    return;
  }
}
