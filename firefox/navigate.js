import { navigationLimit, sleep } from "./settle.js";

const requestPatience = 500;

export async function navigate(session, url) {
  const start = Date.now();
  const { document, moved } = session;
  try {
    await chrome.tabs.update(session.tab, { url });
  } catch {
    return { error: "Firefox doesn't let extensions open this address." };
  }
  const requestOf = () => [...session.requests.values()].findLast((request) => request.navigation && request.started >= start);
  while (session.document === document && session.moved === moved && Date.now() - start < navigationLimit) {
    const request = requestOf();
    if (request?.failed) break;
    if (request?.done) return { isDownload: true };
    if (!request && Date.now() - start > requestPatience && (await chrome.tabs.get(session.tab)).status === "complete") break;
    await sleep(5);
  }
  const request = requestOf();
  return { error: request?.failed ? request.status : undefined };
}
