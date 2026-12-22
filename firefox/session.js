import { checkTab } from "./access.js";
import { answered } from "./answer.js";

const idleLimit = 5 * 60 * 1000;
const requestLimit = 500;
const bodyLimit = 1024 * 1024;
const downloadPatience = 500;
const everywhere = { urls: ["<all_urls>"] };
const types = { main_frame: "Document", sub_frame: "Document", xmlhttprequest: "Fetch", script: "Script", stylesheet: "Stylesheet", image: "Image", font: "Font", media: "Media", websocket: "WebSocket" };
const sessions = new Map();

function bodyOf({ requestBody }) {
  if (requestBody?.formData) return JSON.stringify(requestBody.formData);
  const decoder = new TextDecoder();
  return requestBody?.raw?.map(({ bytes }) => (bytes ? decoder.decode(bytes, { stream: true }) : "")).join("");
}

function keepResponse(request) {
  const filter = chrome.webRequest.filterResponseData(request.id);
  const decoder = new TextDecoder();
  filter.ondata = ({ data }) => {
    filter.write(data);
    if (request.response.length < bodyLimit) request.response += decoder.decode(data, { stream: true });
  };
  filter.onstop = () => filter.close();
}

function observe(session) {
  const { requests } = session;
  const started = (details) => {
    const { requestId: id, method, url, type } = details;
    const request = { id, method, url, body: bodyOf(details), response: "", type: types[type] ?? "Other", navigation: type === "main_frame", started: Date.now(), status: "pending", done: false };
    session.lastRequest = Date.now();
    requests.delete(id);
    requests.set(id, request);
    if (requests.size > requestLimit) requests.delete(requests.keys().next().value);
    if (request.type === "Fetch") keepResponse(request);
  };
  const finish = (id, changes) => {
    const request = requests.get(id);
    if (!request) return;
    session.lastRequest = Date.now();
    Object.assign(request, changes);
    if (request.navigation) setTimeout(() => (request.done = true), downloadPatience);
    else request.done = true;
  };
  const completed = ({ requestId, statusCode }) => finish(requestId, { status: statusCode });
  const failed = ({ requestId, error }) => finish(requestId, { status: error, failed: error !== "NS_BINDING_ABORTED" });
  const filter = { ...everywhere, tabId: session.tab };
  chrome.webRequest.onBeforeRequest.addListener(started, filter, ["blocking", "requestBody"]);
  chrome.webRequest.onCompleted.addListener(completed, filter);
  chrome.webRequest.onErrorOccurred.addListener(failed, filter);
  return () => {
    chrome.webRequest.onBeforeRequest.removeListener(started);
    chrome.webRequest.onCompleted.removeListener(completed);
    chrome.webRequest.onErrorOccurred.removeListener(failed);
  };
}

function serve(target, call) {
  const setCall = (value) => void (globalThis.tabunukiCall = value);
  return Promise.all([
    chrome.scripting.executeScript({ target, injectImmediately: true, func: setCall, args: [call] }),
    chrome.scripting.executeScript({ target, injectImmediately: true, files: ["watch.js"] }),
  ]).catch(() => {});
}

chrome.webNavigation.onCommitted.addListener(({ tabId, frameId, url, documentId }) => {
  const session = sessions.get(tabId);
  if (!session) return;
  serve({ tabId, frameIds: [frameId] }, session.call);
  if (frameId) return;
  for (const request of session.requests.values()) if (request.navigation) request.done = true;
  Object.assign(session, { url, document: documentId, committed: Date.now() });
});

chrome.webNavigation.onReferenceFragmentUpdated.addListener(({ tabId, frameId, url }) => {
  const session = !frameId && sessions.get(tabId);
  if (session) Object.assign(session, { url, moved: Date.now() });
});

async function openBehind({ id, windowId }, url) {
  const { id: opened } = await chrome.tabs.create({ url, openerTabId: id, windowId, active: false });
  return opened;
}

chrome.runtime.onMessage.addListener(({ answered, opens }, { tab }) => {
  const session = sessions.get(tab?.id);
  if (!session) return;
  if (answered) session.answered.push(answered);
  if (opens) session.opening.push(openBehind(tab, opens).catch(() => null));
});

function forget(tab) {
  const session = sessions.get(tab);
  if (!session) return;
  clearTimeout(session.idle);
  session.unobserve();
  sessions.delete(tab);
}

chrome.tabs.onRemoved.addListener(forget);

async function start(tab) {
  const session = { tab, answered: [], opening: [], requests: new Map(), lastRequest: 0, committed: 0, moved: 0 };
  session.unobserve = observe(session);
  sessions.set(tab, session);
  try {
    const { discarded, url } = await chrome.tabs.get(tab);
    session.url = url;
    if (discarded) await chrome.tabs.reload(tab);
    return session;
  } catch (error) {
    forget(tab);
    throw error;
  }
}

export function use(tab, work, { dismiss = false } = {}) {
  const key = String(tab);
  return navigator.locks.request(key, async () => {
    await checkTab(tab);
    const session = sessions.get(tab) ?? (await start(tab));
    clearTimeout(session.idle);
    session.idle = null;
    session.call = { dismiss };
    const target = { tabId: tab, allFrames: true };
    try {
      await answered(serve(target, session.call));
      return await work(session);
    } finally {
      session.call = null;
      if (sessions.get(tab) === session) {
        serve(target, null);
        const timer = setTimeout(() => navigator.locks.request(key, () => sessions.get(tab)?.idle === timer && forget(tab)), idleLimit);
        session.idle = timer;
      }
    }
  });
}
