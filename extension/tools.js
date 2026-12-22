import { allowsSite, checkSite, share, usableTabs } from "./access.js";
import { answered, Unresponsive } from "./answer.js";
import { readsFiles } from "./engine.js";
import { evaluate } from "./evaluate.js";
import { extras } from "./extras.js";
import { Blocked, look as readPage } from "./frames.js";
import { messages, responseOf } from "./logs.js";
import { navigate } from "./navigate.js";
import { keepPopupsBehind } from "./popups.js";
import { cut, pageLimit, text } from "./reply.js";
import { use } from "./session.js";
import { navigationLimit, settle, sleep } from "./settle.js";
import { capture } from "./shot.js";
import { perform } from "./steps.js";

const changeLimit = 8000;
const settleLimit = 3000;
const shown = new Map();

chrome.tabs.onRemoved.addListener((tab) => shown.delete(tab));

function matcher(find) {
  try {
    const pattern = new RegExp(find, "i");
    return (line) => pattern.test(line);
  } catch {
    return (line) => line.toLowerCase().includes(find.toLowerCase());
  }
}

const heading = (tab, page) => `Tab ${tab}: ${page.title}\n${page.url}${page.loading ? "\nStill loading. Look again for the rest." : ""}`;

async function read(tab, links) {
  const page = await readPage(tab, links);
  if (!links) shown.set(tab, page);
  return page;
}

function added(lines, before) {
  const counts = new Map();
  for (const line of before) counts.set(line, (counts.get(line) ?? 0) + 1);
  return lines.filter((line) => {
    const count = counts.get(line) ?? 0;
    counts.set(line, count - 1);
    return count <= 0;
  });
}

const refsIn = (line) => line.match(/(?<=\[)(f\d+)?e\d+/g) ?? [];

async function changes(tab, limit) {
  const before = shown.get(tab);
  const page = await read(tab);
  if (before?.document !== page.document) return cut(`${heading(tab, page)}\n\n${page.lines.join("\n")}`, limit);
  const fresh = added(page.lines, before.lines);
  const updated = new Set(fresh.flatMap(refsIn));
  const removed = added(before.lines, page.lines).filter((line) => !refsIn(line).some((ref) => updated.has(ref)));
  const lines = [...fresh.map((line) => `+ ${line}`), ...removed.map((line) => `- ${line}`)];
  const moved = before.url === page.url ? "" : `${heading(tab, page)}\n`;
  if (lines.length) return moved + cut(lines.join("\n"), limit);
  const isSame = page.lines.every((line, index) => line === before.lines[index]);
  return `${moved}${isSame ? "Nothing" : "Only the order"} changed on the page.`;
}

async function tabs({ close = [] }) {
  const closing = [close].flat();
  const list = await usableTabs();
  const missing = closing.filter((id) => !list.some((tab) => tab.id === id));
  if (missing.length) throw new Error(`There's no tab ${missing.join(", ")}.`);
  if (closing.length) await chrome.tabs.remove(closing);
  const left = closing.length ? await usableTabs() : list;
  return text(left.map(({ id, title, url, active }) => `${id}${active ? " (active)" : ""} ${title}\n  ${url}`).join("\n") || "No tabs yet. Use open to get one.");
}

const travel = { back: chrome.tabs.goBack, forward: chrome.tabs.goForward, reload: chrome.tabs.reload };

function complete(url) {
  if (/^[a-z]:[\\/]/i.test(url)) return `file:///${url}`;
  if (/^[a-z][a-z\d+.-]*:(?!\d)/i.test(url)) return url;
  if (url.startsWith("/")) return `file://${url}`;
  return `${/^(localhost|127\.|0\.0\.0\.0|\[)/.test(url) ? "http" : "https"}://${url}`;
}

async function open({ url, tab, limit = pageLimit }) {
  const action = Object.hasOwn(travel, url) && travel[url];
  if (action && tab == null) throw new Error(`${url} needs "tab".`);
  const address = action ? "" : complete(url);
  if (address && !URL.canParse(address)) throw new Error(`${url} isn't a web address.`);
  checkSite(address);
  const go = async (session) => {
    const id = session.tab;
    const start = Date.now();
    if (action) await action(id);
    else {
      const { isDownload, error } = await navigate(session, address);
      if (isDownload) return text(`Tab ${id} is downloading ${address}`);
      if (error) {
        if (tab == null) await chrome.tabs.remove(id);
        throw new Error(`Couldn't open ${address}: ${error}`);
      }
    }
    await settle(session, start, settleLimit);
    const page = await read(id).catch((error) => {
      if (error instanceof Blocked) throw new Error(`Tab ${id} is open. ${error.message}`);
      throw error;
    });
    return text(cut([heading(id, page), "", ...page.lines].join("\n"), limit));
  };
  if (tab != null) return use(tab, async (session) => (await keepPopupsBehind(session, () => go(session))).result);
  const { id } = await chrome.tabs.create({ url: "about:blank", active: false });
  try {
    const deadline = Date.now() + navigationLimit;
    while ((await chrome.tabs.get(id)).status !== "complete") {
      if (Date.now() >= deadline) throw new Unresponsive();
      await sleep(5);
    }
    await share(id);
    return await use(id, go);
  } catch (error) {
    const current = await chrome.tabs.get(id).catch(() => null);
    if (current?.url === "about:blank" && (!current.pendingUrl || current.pendingUrl === address)) await chrome.tabs.remove(id).catch(() => {});
    throw error;
  }
}

const look = ({ tab, find, links, limit = pageLimit }) =>
  use(tab, async (session) => {
    await settle(session, Date.now(), 0);
    const page = await read(tab, links);
    const lines = find ? page.lines.filter(matcher(find)) : page.lines;
    return text(cut([heading(tab, page), "", ...(lines.length ? lines : [find ? `Nothing matches ${find}.` : "The page is empty."])].join("\n"), limit));
  });

const act = ({ tab, steps, dismiss, wait = 3, limit = changeLimit, transfer }) =>
  use(
    tab,
    async (session) => {
      if (!steps?.length) throw new Error('act needs "steps".');
      if (!readsFiles && !transfer && steps.some(({ files }) => files?.length)) return { wantsFiles: true };
      if (!shown.has(tab)) await read(tab);
      session.answered = [];
      const report = [];
      const start = Date.now();
      const { result: failed, opened } = await keepPopupsBehind(session, async () => {
        try {
          for (const step of steps) report.push(await perform(session, step, { patience: wait * 1000, transfer }));
          await settle(session, start, settleLimit);
          return false;
        } catch (error) {
          if (error instanceof Unresponsive) throw error;
          report.push(`Step ${report.length + 1} of ${steps.length} failed: ${error.message}`);
          return true;
        }
      });
      for (const id of opened) {
        const popup = await chrome.tabs.get(id).catch(() => null);
        if (!popup) continue;
        await share(id).catch(() => {});
        report.push(`Opened tab ${id}: ${popup.url || popup.pendingUrl}`);
      }
      report.push(...session.answered, "", await changes(tab, limit));
      return { ...text(report.join("\n")), isError: failed };
    },
    { dismiss },
  );

const evalCode = ({ tab, code, timeout = 30, limit = pageLimit }) =>
  use(tab, async (session) => {
    const limitInMs = timeout * 1000;
    const late = new Error(`The code didn't finish in ${timeout} seconds.`);
    const { result } = await keepPopupsBehind(session, () => answered(evaluate(tab, code, limitInMs), limitInMs, late));
    return text(cut(result, limit));
  });

const shot = ({ tab, path, ...options }) =>
  use(tab, async (session) => {
    const { type, data } = await capture(session, { path, ...options });
    return path ? { ...text(`Saved ${path}`), image: data } : { content: [{ type: "image", mimeType: type, data }] };
  });

const logs = ({ tab, find, request, limit = pageLimit }) =>
  use(tab, async (session) => {
    const requests = [...session.requests.values()].filter(({ type, url }) => type !== "Document" || allowsSite(url));
    if (request) {
      const found = requests.find(({ id }) => id === request);
      if (!found) throw new Error(`There's no request ${request}. Use logs to see them.`);
      const { method, url, status, body } = found;
      return text(cut([`${method} ${url} ${status}`, ...(body ? ["", body] : []), "", await responseOf(tab, found)].join("\n"), limit));
    }
    const sent = requests.filter(({ url }) => !url.startsWith("data:")).map(({ id, method, url, status, type }) => `[${id}] ${method} ${status} ${type} ${url.slice(0, 200)}`);
    const lines = [...(await messages(tab)), ...sent];
    return text(cut((find ? lines.filter(matcher(find)) : lines).join("\n") || "No messages or requests yet.", limit));
  });

export const tools = { act, eval: evalCode, logs, look, open, shot, tabs, ...extras };
