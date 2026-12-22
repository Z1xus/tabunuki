import { checkSite, checkTab } from "./access.js";
import { answered, Unresponsive } from "./answer.js";

const idleLimit = 5 * 60 * 1000;
const requestLimit = 500;
const sessions = new Map();
const waiters = new Set();

const awake = { format: "jpeg", quality: 1, maxWidth: 16, maxHeight: 16 };
const autoAttach = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true };

const listeners = {
  async "Inspector.targetCrashed"(session) {
    if ((await chrome.tabs.get(session.tab)).status !== "unloaded") return;
    session.crashed = true;
    forget(session.tab);
    await chrome.debugger.detach({ tabId: session.tab });
  },
  "Target.attachedToTarget"({ tab }, { sessionId }) {
    const frame = { tabId: tab, sessionId };
    chrome.debugger.sendCommand(frame, "Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
    chrome.debugger.sendCommand(frame, "Target.setAutoAttach", autoAttach).catch(() => {});
  },
  "Page.javascriptDialogOpening"(session, { type, message }) {
    session.unloading = type === "beforeunload";
    session.dialog = { type, message };
    if (!session.idle) answerDialog(session);
  },
  "Page.javascriptDialogClosed"(session) {
    session.unloading = false;
    session.dialog = null;
  },
  "Page.windowOpen"(session) {
    session.popups++;
  },
  "Page.frameDetached"(session, { frameId }) {
    finishDocuments(session, frameId);
  },
  "Page.frameNavigated"(session, { frame }) {
    finishDocuments(session, frame.id);
    if (frame.parentId) return;
    session.mainFrame = frame.id;
    session.url = frame.url;
    session.document = frame.loaderId;
    session.expected = null;
    session.committed = Date.now();
  },
  "Network.requestWillBeSent"(session, { requestId, request, type, frameId }) {
    session.lastRequest = Date.now();
    session.requests.delete(requestId);
    session.requests.set(requestId, {
      id: requestId,
      method: request.method,
      url: request.url,
      body: request.postData,
      type,
      frame: frameId,
      navigation: type === "Document" && frameId === session.mainFrame,
      started: Date.now(),
      status: "pending",
      done: false,
    });
    if (session.requests.size > requestLimit) session.requests.delete(session.requests.keys().next().value);
  },
  "Network.responseReceived"(session, { requestId, response }) {
    const request = session.requests.get(requestId);
    if (request) request.status = response.status;
  },
  "Network.loadingFinished"(session, { requestId }) {
    session.lastRequest = Date.now();
    const request = session.requests.get(requestId);
    if (request && !request.navigation) request.done = true;
  },
  "Network.loadingFailed"(session, { requestId, errorText }) {
    session.lastRequest = Date.now();
    const request = session.requests.get(requestId);
    if (request) Object.assign(request, { status: errorText, done: true });
  },
};

chrome.debugger.onEvent.addListener(({ tabId }, method, params) => {
  const session = sessions.get(tabId);
  if (session) listeners[method]?.(session, params);
  for (const waiter of waiters) if (waiter.tab === tabId && waiter.method === method) waiter.receive(params);
});

function forget(tab) {
  clearTimeout(sessions.get(tab)?.idle);
  sessions.delete(tab);
}

chrome.debugger.onDetach.addListener(({ tabId }) => forget(tabId));

function finishDocuments(session, frame) {
  for (const request of session.requests.values()) if (request.type === "Document" && request.frame === frame) request.done = true;
}

function answerDialog(session) {
  const { type, message } = session.dialog;
  const accept = type === "beforeunload" || !session.dismiss;
  session.dialog = null;
  if (type !== "beforeunload") session.answered.push(`${accept ? "Accepted" : "Dismissed"} ${type}: ${JSON.stringify(message)}`);
  chrome.debugger.sendCommand({ tabId: session.tab }, "Page.handleJavaScriptDialog", { accept }).catch(() => {});
}

async function attach(session) {
  const target = { tabId: session.tab };
  if ((await chrome.tabs.get(session.tab)).status === "unloaded") await chrome.tabs.reload(session.tab);
  try {
    await chrome.debugger.attach(target, "1.3");
  } catch (error) {
    if (!error.message.startsWith("Another debugger is already attached")) throw error;
    await command(session.tab, "Page.getFrameTree").catch((cause) => {
      throw cause instanceof Unresponsive ? cause : error;
    });
    await chrome.debugger.detach(target);
    await chrome.debugger.attach(target, "1.3");
  }
  const [{ frameTree }] = await answered(Promise.all([
    chrome.debugger.sendCommand(target, "Page.getFrameTree"),
    chrome.debugger.sendCommand(target, "Page.enable"),
    chrome.debugger.sendCommand(target, "Network.enable"),
    chrome.debugger.sendCommand(target, "Emulation.setFocusEmulationEnabled", { enabled: true }),
    chrome.debugger.sendCommand(target, "Target.setAutoAttach", autoAttach),
  ])).catch(async (error) => {
    await chrome.debugger.detach(target).catch(() => {});
    throw error;
  });
  session.mainFrame = frameTree.frame.id;
  session.url = frameTree.frame.url;
}

export function use(tab, work, { dismiss = false } = {}) {
  const key = String(tab);
  return navigator.locks.request(key, async () => {
    await checkTab(tab);
    let session = sessions.get(tab);
    if (!session) {
      session = { tab, answered: [], popups: 0, casts: 0, dialog: null, requests: new Map(), lastRequest: 0, committed: 0 };
      sessions.set(tab, session);
    }
    clearTimeout(session.idle);
    session.idle = null;
    session.dismiss = dismiss;
    try {
      if (!session.mainFrame) await attach(session);
      if (session.dialog) answerDialog(session);
      startCast(session, awake).catch(() => {});
      return await work(session);
    } catch (error) {
      if (!session.mainFrame) sessions.delete(tab);
      if (session.crashed) throw new Error("The page crashed. The next call reloads it.");
      if (/^(Detached while|Cannot attach to this target|Cannot access)/.test(error.message)) throw new Error("The browser doesn't let extensions control this page.");
      throw error;
    } finally {
      if (sessions.get(tab) === session) {
        command(tab, "Page.stopScreencast").catch(() => {});
        const timer = setTimeout(() =>
          navigator.locks.request(key, () => {
            if (sessions.get(tab)?.idle !== timer) return;
            sessions.delete(tab);
            return chrome.debugger.detach({ tabId: tab }).catch(() => {});
          }), idleLimit);
        session.idle = timer;
      }
    }
  });
}

const command = (tab, method, params, limit) =>
  answered(chrome.debugger.sendCommand({ tabId: tab }, method, params), limit).catch((error) => {
    if (error.message.startsWith("Debugger is not attached")) forget(tab);
    throw error.message.startsWith("{") ? new Error(JSON.parse(error.message).message) : error;
  });

export async function send(tab, method, params, limit) {
  checkSite(sessions.get(tab)?.url ?? "");
  const result = await command(tab, method, params, limit);
  checkSite(sessions.get(tab)?.url ?? "");
  return result;
}

export function startCast(session, options) {
  session.casts++;
  return send(session.tab, "Page.startScreencast", options);
}

export function next(tab, method, timeout, accepts = () => true) {
  return new Promise((resolve) => {
    const waiter = { tab, method, receive: (params) => accepts(params) && receive(params) };
    const timer = setTimeout(receive, timeout);
    function receive(params) {
      clearTimeout(timer);
      waiters.delete(waiter);
      resolve(params);
    }
    waiters.add(waiter);
  });
}

export async function collect(tab, methods, work) {
  const events = [];
  const collectors = methods.map((method) => ({ tab, method, receive: (params) => events.push({ method, ...params }) }));
  for (const collector of collectors) waiters.add(collector);
  try {
    await work();
  } finally {
    for (const collector of collectors) waiters.delete(collector);
  }
  return events;
}
