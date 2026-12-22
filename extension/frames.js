import { allowsSite, checkSite } from "./access.js";
import { answered, Unresponsive } from "./answer.js";
import { blockedAdvice, pageScripts } from "./engine.js";
import { settings } from "./settings.js";

const nextIds = new Map();
const frameLimit = 3000;
const goneDocument = /^(No document with id|Invalid documentId|Frame with ID \d+ was removed)/;
const invisible = "*, ::backdrop { opacity: 0 !important }";

chrome.tabs.onRemoved.addListener((tab) => nextIds.delete(tab));

const call = (method, args) => {
  const result = globalThis.tabunuki ? globalThis.tabunuki[method](...args) : undefined;
  return result instanceof Promise ? result.then((value) => ({ value })) : globalThis.tabunuki && { value: result };
};

export class Blocked extends Error {
  message = `The browser doesn't let extensions read this page. ${blockedAdvice}`;
}

async function sortFrames(tab) {
  const frames = await chrome.webNavigation.getAllFrames({ tabId: tab });
  const byId = new Map(frames.map((frame) => [frame.frameId, frame]));
  const isAllowed = (frame) => !frame || (allowsSite(frame.url) && isAllowed(byId.get(frame.parentFrameId)));
  return Object.groupBy(frames, (frame) => (isAllowed(frame) ? "allowed" : "blocked"));
}

async function targetOf(tab, frame) {
  if (settings.sites === "all") return { tabId: tab, frameIds: [frame] };
  const { allowed = [] } = await sortFrames(tab);
  const found = allowed.find(({ frameId }) => frameId === frame);
  if (!found) throw new Error("The user doesn't let agents use this frame.");
  return { tabId: tab, documentIds: [found.documentId] };
}

async function runIn(findTarget, method, args) {
  try {
    return await runOnce(await findTarget(), method, args);
  } catch (error) {
    if (goneDocument.test(error.message)) return runOnce(await findTarget(), method, args);
    throw error;
  }
}

async function inject(script) {
  const results = await answered(chrome.scripting.executeScript(script)).catch((error) => {
    throw /^Cannot access|cannot be scripted|^Missing host permission/.test(error.message) ? new Blocked() : error;
  });
  const failed = results.find((entry) => Object.hasOwn(entry, "error"));
  if (failed) throw new Error(failed.error?.message ?? String(failed.error));
  return results;
}

async function runOnce(target, method, args) {
  const script = { target, injectImmediately: true, func: call, args: [method, args] };
  const first = await inject(script);
  const prepare = async ({ frameId, documentId }) => {
    const document = { tabId: target.tabId, documentIds: [documentId] };
    try {
      await inject({ target: document, injectImmediately: true, files: pageScripts });
      return await inject({ ...script, target: document });
    } catch (error) {
      if (target.allFrames && frameId && goneDocument.test(error.message)) return [];
      throw error;
    }
  };
  const results = (await Promise.all(first.map((entry) => (entry.result ? [entry] : prepare(entry))))).flat();
  return results.filter(({ result }) => result).map(({ frameId, documentId, result }) => ({ frame: frameId, document: documentId, ...result.value, value: result.value }));
}

export async function run(tab, frame, method, ...args) {
  const [result] = await runIn(() => targetOf(tab, frame), method, args);
  return result?.value;
}

async function runAll(tab, method, ...args) {
  const runWith = (target) => runIn(() => target, method, [nextIds.get(tab) ?? 1, ...args]);
  const everywhere = runWith({ tabId: tab, allFrames: true });
  const results = await answered(everywhere, frameLimit).catch((error) => {
    if (!(error instanceof Unresponsive)) throw error;
    return runWith({ tabId: tab });
  });
  nextIds.set(tab, Math.max(...results.map(({ nextId }) => nextId)));
  if (settings.sites === "all") return results;
  const { allowed = [] } = await sortFrames(tab);
  return results.filter((result) => allowed.some(({ documentId }) => documentId === result.document));
}

export async function hideBlocked(tab, work) {
  const { blocked } = settings.sites === "all" ? {} : await sortFrames(tab);
  if (!blocked) return work();
  const style = { target: { tabId: tab, documentIds: blocked.map(({ documentId }) => documentId) }, css: invisible, origin: "USER" };
  await chrome.scripting.insertCSS(style);
  try {
    return await work();
  } finally {
    await chrome.scripting.removeCSS(style).catch(() => {});
  }
}

const withFrame = (text, frame) => text.replaceAll("\u0001", frame ? `f${frame}` : "");

export async function look(tab, links = false) {
  const [pages, frames] = await Promise.all([runAll(tab, "look", links), chrome.webNavigation.getAllFrames({ tabId: tab })]);
  checkSite(frames.find(({ frameId }) => frameId === 0).url);
  const parents = new Map(frames.map(({ frameId, parentFrameId }) => [frameId, parentFrameId]));
  const remaining = new Set(pages.filter(({ frame }) => frame));
  const expand = (page) =>
    page.lines.flatMap((line) => {
      if (line[0] !== "\u0002") return [withFrame(line, page.frame)];
      const [key, url] = line.slice(1).split(" ");
      const children = [...remaining].filter((child) => parents.get(child.frame) === page.frame && child.key === Number(key));
      const child = children.find((item) => item.url === url) ?? children[0];
      if (!child) return [];
      remaining.delete(child);
      const lines = expand(child);
      return lines.length ? ["iframe:", ...lines.map((inner) => `  ${inner}`)] : [];
    });
  const main = pages.find(({ frame }) => frame === 0);
  return { title: main.title, url: main.url, loading: main.loading, document: main.document, lines: expand(main) };
}

export async function find(tab, target, wantsField = false) {
  const [, frame, id] = target.match(/^\[?(?:f(\d+))?e(\d+)\b/) ?? [];
  if (id) return { frame: Number(frame ?? 0), id: Number(id), text: target.replace(/^\[|\]$/g, "") };
  const results = await runAll(tab, "find", target, wantsField);
  const [best] = results.filter(({ id }) => id).sort((a, b) => a.rank - b.rank || a.frame - b.frame);
  if (!best) return { close: results.flatMap(({ close, frame }) => close.map((text) => withFrame(text, frame))).slice(0, 5) };
  const more = best.count > 1 ? ` (first of ${best.count} matches)` : "";
  return { frame: best.frame, id: best.id, text: withFrame(best.text, best.frame) + more };
}

export async function toPage(tab, frame, area) {
  let moved = area;
  while (frame) {
    const { parentFrameId, url } = await chrome.webNavigation.getFrame({ tabId: tab, frameId: frame });
    moved = await run(tab, parentFrameId, "fromFrame", await run(tab, frame, "ownKey"), url, moved);
    frame = parentFrameId;
  }
  return moved;
}
