/** A completed, top-level shortcut navigation. A URL alone cannot identify a document. */
export interface StartPage {
  tabId: number;
  url: string;
  documentId: string;
}

export async function isCurrentStartPage({ tabId, url, documentId }: StartPage): Promise<boolean> {
  try {
    const [tab, frame] = await Promise.all([
      chrome.tabs.get(tabId),
      chrome.webNavigation.getFrame({ tabId, frameId: 0 }),
    ]);
    return (
      tab.id === tabId &&
      tab.url === url &&
      !tab.pendingUrl &&
      frame?.url === url &&
      frame.documentId === documentId &&
      frame.documentLifecycle === 'active' &&
      !frame.errorOccurred
    );
  } catch {
    return false;
  }
}

/** Subscribe before update. Neither the update acknowledgement nor a tab's load state proves which page loaded. */
export async function openStartPage(
  tabId: number,
  address: string,
  signal: AbortSignal,
): Promise<StartPage | undefined> {
  if (signal.aborted) return;
  const url = new URL(address).href;
  const nav = chrome.webNavigation;
  type Event = chrome.webNavigation.WebNavigationBaseCallbackDetails;
  const main = (e: Event) => e.tabId === tabId && e.frameId === 0;
  let started = false;
  let accepted = false;
  let completed = false;
  let page: StartPage | undefined;
  let finish!: (page?: StartPage) => void;
  const loaded = new Promise<StartPage | undefined>(resolve => {
    finish = resolve;
  });
  const fail = () => finish();
  const before = (e: Event) => {
    if (!main(e)) return;
    if (started || e.url !== url) return fail();
    started = true;
  };
  const commit = (e: chrome.webNavigation.WebNavigationFramedCallbackDetails) => {
    if (!main(e)) return;
    if (!started || page || e.url !== url || !e.documentId || e.documentLifecycle !== 'active') return fail();
    page = { tabId, url, documentId: e.documentId };
  };
  const complete = (e: chrome.webNavigation.WebNavigationFramedCallbackDetails) => {
    if (!main(e)) return;
    if (!page || e.url !== url || page.documentId !== e.documentId) return fail();
    completed = true;
    if (accepted) finish(page);
  };
  const error = (e: Event) => {
    if (main(e)) fail();
  };
  const removed = (id: number) => {
    if (id === tabId) fail();
  };
  const timer = setTimeout(fail, 15_000);
  try {
    signal.addEventListener('abort', fail, { once: true });
    nav.onBeforeNavigate.addListener(before);
    nav.onCommitted.addListener(commit);
    nav.onCompleted.addListener(complete);
    nav.onErrorOccurred.addListener(error);
    chrome.tabs.onRemoved.addListener(removed);
    void chrome.tabs.update(tabId, { url }).then(tab => {
      if (tab?.id !== tabId) return fail();
      accepted = true;
      if (completed) finish(page);
    }, fail);
    return await loaded;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', fail);
    nav.onBeforeNavigate.removeListener(before);
    nav.onCommitted.removeListener(commit);
    nav.onCompleted.removeListener(complete);
    nav.onErrorOccurred.removeListener(error);
    chrome.tabs.onRemoved.removeListener(removed);
  }
}
