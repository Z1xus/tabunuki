import { share } from "../access.js";
import { ready, save, settings } from "../settings.js";

const form = document.forms[0];
const [groups, shareButton, trusted, code] = document.querySelectorAll("#groups, #share, #trusted, #code");
const codePermission = { permissions: chrome.runtime.getManifest().optional_permissions ?? [] };
const isPopup = !(await chrome.tabs.getCurrent());

function switchFor(name, value) {
  const row = document.createElement("label");
  row.className = "row";
  const label = document.createElement("span");
  label.textContent = value;
  const input = document.createElement("input");
  Object.assign(input, { type: "checkbox", className: "switch", name, value, checked: settings[name].includes(value) });
  row.append(label, input);
  return row;
}

async function render() {
  const open = (await chrome.tabGroups.query({})).map(({ title }) => title).filter(Boolean);
  for (const name of ["tabs", "sites", "agents"]) form[name].value = settings[name];
  groups.replaceChildren(...[...new Set([...settings.groups, ...open])].map((title) => switchFor("groups", title)));
  trusted.replaceChildren(...settings.seen.map((agent) => switchFor("trusted", agent)));
  groups.hidden = settings.tabs !== "groups";
  shareButton.hidden = groups.hidden || !isPopup || !settings.groups.length;
  form.hosts.hidden = settings.sites === "all";
  code.hidden = await chrome.permissions.contains(codePermission);
  trusted.hidden = settings.agents === "all" || !settings.seen.length;
}

function hostOf(line) {
  const url = line.includes("://") ? line : `https://${line}`;
  return !/\s/.test(line) && URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : "";
}

function saveHosts() {
  const lines = form.hosts.value.split("\n").map((line) => line.trim().replace(/^\*\./, "")).filter(Boolean);
  const wrong = lines.find((line) => !hostOf(line));
  form.hosts.setCustomValidity(wrong ? `${wrong} isn't a site.` : "");
  save({ hosts: lines.map(hostOf).filter(Boolean) });
}

form.oninput = async ({ target: { name, type, value } }) => {
  if (name === "hosts") return saveHosts();
  const checked = () => [...form.querySelectorAll(`[name=${name}]:checked`)].map((input) => input.value);
  await save({ [name]: type === "checkbox" ? checked() : value });
};
form.hosts.onchange = () => form.hosts.reportValidity();
shareButton.onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await share(tab.id);
};
code.querySelector("button").onclick = async () => {
  await chrome.permissions.request(codePermission);
  render();
};

document.body.classList.toggle("page", !isPopup);
await ready;
form.hosts.value = settings.hosts.join("\n");
render();
chrome.storage.local.onChanged.addListener(render);
