import { ready, save, settings } from "./settings.js";

const approvalLimit = 50000;
const approvalPoll = 200;
const waiting = new Set();

const showWaiting = () => chrome.action.setBadgeText({ text: waiting.size ? String(waiting.size) : "" });

export async function admit(agent) {
  await ready;
  if (settings.tabs === "none") throw new Error("The user turned off browser access.");
  if (settings.agents === "all" || settings.trusted.includes(agent)) return;
  if (!settings.seen.includes(agent)) await save({ seen: [...settings.seen, agent] });
  waiting.add(agent);
  showWaiting();
  try {
    for (const deadline = Date.now() + approvalLimit; !settings.trusted.includes(agent);) {
      if (Date.now() > deadline) throw new Error(`The user hasn't allowed ${agent} yet. Ask them to click the Tabunuki icon.`);
      await new Promise((done) => setTimeout(done, approvalPoll));
    }
  } finally {
    waiting.delete(agent);
    showWaiting();
  }
}

const hostOf = (url) => new URL(url.replace(/^(blob|filesystem|view-source):/, "")).hostname.replace(/\.$/, "");

export function allowsSite(url) {
  if (/^(chrome|moz)-extension:/.test(url)) return false;
  if (settings.sites === "all" || !url || /^(about|chrome-error|data):/.test(url)) return true;
  const host = hostOf(url);
  const isListed = settings.hosts.some((listed) => host === listed || host.endsWith(`.${listed}`));
  return isListed === (settings.sites === "only");
}

export function checkSite(url) {
  if (!allowsSite(url)) throw new Error(`The user doesn't let agents use ${hostOf(url)}.`);
}

async function isShared({ groupId, openerTabId, windowId }) {
  if (settings.tabs === "all") return true;
  if (groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE && settings.groups.includes((await chrome.tabGroups.get(groupId)).title)) return true;
  if (!openerTabId || (await chrome.windows.get(windowId)).type !== "popup") return false;
  return isShared(await chrome.tabs.get(openerTabId));
}

async function tabOf(id) {
  try {
    return await chrome.tabs.get(id);
  } catch {
    throw new Error(`There's no tab ${id}. Use tabs to see the open ones.`);
  }
}

export async function checkTab(id) {
  const tab = await tabOf(id);
  if (!(await isShared(tab))) throw new Error(`The user doesn't share tab ${id}. Use tabs to see the shared ones, or open a new one.`);
  checkSite(tab.url);
}

export async function usableTabs() {
  const tabs = await chrome.tabs.query({});
  const isUsable = await Promise.all(tabs.map((tab) => allowsSite(tab.url) && isShared(tab)));
  return tabs.filter((_, index) => isUsable[index]);
}

export async function share(id) {
  if (settings.tabs === "all") return;
  const [title] = settings.groups;
  if (!title) throw new Error("The user shares no tab group.");
  await navigator.locks.request("share", async () => {
    const group = (await chrome.tabGroups.query({})).find((item) => item.title === title);
    const groupId = await chrome.tabs.group({ tabIds: id, groupId: group?.id });
    if (!group) await chrome.tabGroups.update(groupId, { title, color: "orange" });
  });
}

export const isLimited = () => settings.tabs !== "all" || settings.sites !== "all";
