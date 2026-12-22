import { admit } from "./access.js";
import { tools } from "./tools.js";

const guide = "https://z1xus.github.io/tabunuki/#agents";
let port;

function connect() {
  if (port) return;
  port = chrome.runtime.connectNative("tabunuki");
  port.onMessage.addListener(async ({ call, request }, source) => {
    try {
      const { agent, name, arguments: input } = request;
      if (!Object.hasOwn(tools, name)) throw new Error(`This browser has no tool ${name}.`);
      await admit(agent);
      const { image, wantsFiles, ...result } = await tools[name](input);
      if (port === source) port.postMessage({ call, result, image, wantsFiles });
    } catch (error) {
      if (port === source) port.postMessage({ call, result: { content: [{ type: "text", text: error.message }], isError: true } });
    }
  });
  port.onDisconnect.addListener(() => {
    port = null;
    void chrome.runtime.lastError;
  });
}

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") chrome.tabs.create({ url: guide });
});
chrome.runtime.onStartup.addListener(connect);
chrome.alarms.onAlarm.addListener(connect);
chrome.alarms.create("reconnect", { periodInMinutes: 0.5 });
chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });
connect();
