import { sleep } from "./settle.js";

const openLimit = 2000;

async function keepBehind(id, sourceWindow, previous) {
  const { windowId, active } = await chrome.tabs.get(id);
  if (windowId !== sourceWindow) await chrome.windows.update(windowId, { state: "minimized" });
  else if (active) await chrome.tabs.update(previous, { active: true });
}

export async function keepPopupsBehind(session, work) {
  const { windowId } = await chrome.tabs.get(session.tab);
  const [front] = await chrome.tabs.query({ active: true, windowId });
  let current = front.id;
  let previous = current;
  const onActivated = (tab) => {
    if (tab.windowId !== windowId) return;
    previous = current;
    current = tab.tabId;
    if (current === session.tab && session.unloading) keepBehind(current, windowId, previous).catch(() => {});
  };
  const opened = [];
  const onOpened = ({ sourceTabId, tabId }) => {
    if (sourceTabId !== session.tab) return;
    opened.push(tabId);
    keepBehind(tabId, windowId, current === tabId ? previous : current).catch(() => {});
  };
  session.popups = 0;
  chrome.tabs.onActivated.addListener(onActivated);
  chrome.webNavigation.onCreatedNavigationTarget.addListener(onOpened);
  try {
    const result = await work();
    for (const deadline = Date.now() + openLimit; opened.length < session.popups && Date.now() < deadline; ) await sleep(15);
    return { result, opened };
  } finally {
    chrome.tabs.onActivated.removeListener(onActivated);
    chrome.webNavigation.onCreatedNavigationTarget.removeListener(onOpened);
  }
}
