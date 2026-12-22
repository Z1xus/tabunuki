export async function messages(tab) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab }, injectImmediately: true, func: () => globalThis.tabunukiMessages });
  return result ?? [];
}

export const responseOf = (_tab, { response }) => response;
