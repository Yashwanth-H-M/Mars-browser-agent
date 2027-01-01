/** Observe the panel's own window. Only the worker can assign a conversation to a tab. */
export function watchActiveTab(show: (id: number | null) => void): () => void {
  let revision = 0;
  let disposed = false;
  let current: number | null | undefined;
  const refresh = () => {
    const ticket = ++revision;
    const apply = (id: number | null) => {
      if (disposed || ticket !== revision || current === id) return;
      current = id;
      show(id);
    };
    void chrome.tabs.query({ active: true, currentWindow: true }).then(
      tabs => apply(tabs[0]?.id ?? null),
      () => apply(null),
    );
  };
  // Listen before the first query. A replacement can change the tab ID without an activation.
  chrome.tabs.onActivated.addListener(refresh);
  chrome.tabs.onReplaced.addListener(refresh);
  chrome.tabs.onAttached.addListener(refresh);
  chrome.tabs.onDetached.addListener(refresh);
  refresh();
  return () => {
    disposed = true;
    chrome.tabs.onActivated.removeListener(refresh);
    chrome.tabs.onReplaced.removeListener(refresh);
    chrome.tabs.onAttached.removeListener(refresh);
    chrome.tabs.onDetached.removeListener(refresh);
  };
}
