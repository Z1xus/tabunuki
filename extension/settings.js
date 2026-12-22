const defaults = {
  tabs: "all",
  groups: ["Agents"],
  sites: "all",
  hosts: [],
  agents: "all",
  seen: [],
  trusted: [],
};

export const settings = {};

export const ready = chrome.storage.local.get(defaults).then((stored) => Object.assign(settings, stored));
chrome.storage.local.onChanged.addListener((changes) => {
  for (const [name, { newValue }] of Object.entries(changes)) settings[name] = newValue;
});

export const save = (changes) => chrome.storage.local.set(changes);
