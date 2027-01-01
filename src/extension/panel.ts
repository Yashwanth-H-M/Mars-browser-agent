// The manifest supplies one global panel. Open it only in response to a user gesture.
function openPanel(windowId: number): void {
  chrome.sidePanel.open({ windowId }).catch(error => console.warn('[panel] open failed', error));
}

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => undefined);

chrome.action.onClicked.addListener(tab => {
  if (tab.id !== undefined) openPanel(tab.windowId);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (tab?.id === undefined) return;
  if (command === 'open-panel') openPanel(tab.windowId);
});
