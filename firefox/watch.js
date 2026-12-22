(() => {
  if (globalThis.tabunukiMessages) return;
  const messageLimit = 500;
  const page = window.wrappedJSObject;
  const messages = (globalThis.tabunukiMessages = []);

  function record(message) {
    messages.push(message);
    if (messages.length > messageLimit) messages.shift();
  }

  function describe(value) {
    if (typeof value === "string") return value;
    if (Error.isError(value)) return `${value.name}: ${value.message}\n${value.stack}`;
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return String(value);
    }
  }

  function replace(owner, name, stand) {
    const original = owner[name];
    exportFunction(
      function (...args) {
        return globalThis.tabunukiCall ? stand(...args) : Reflect.apply(original, this, args);
      },
      owner,
      { defineAs: name },
    );
  }

  function dialog(type, answer) {
    replace(page, type, (message = "", value = "") => {
      const { dismiss } = globalThis.tabunukiCall;
      chrome.runtime.sendMessage({ answered: `${dismiss ? "Dismissed" : "Accepted"} ${type}: ${JSON.stringify(String(message))}` });
      return answer(!dismiss, String(value));
    });
  }

  dialog("alert", () => undefined);
  dialog("confirm", (accept) => accept);
  dialog("prompt", (accept, value) => (accept ? value : null));

  replace(page, "open", (url = "", target = "") => {
    if (/^_(self|top|parent)$/i.test(target)) window.open(url, target);
    else if (url) chrome.runtime.sendMessage({ opens: new URL(url, document.baseURI).href });
    return null;
  });

  for (const type of ["debug", "error", "info", "log", "warn"]) {
    const original = page.console[type];
    exportFunction(
      (...args) => {
        record(`${type === "warn" ? "warning" : type}: ${args.map(describe).join(" ")}`);
        Reflect.apply(original, page.console, args);
      },
      page.console,
      { defineAs: type },
    );
  }

  addEventListener("error", ({ error, message, filename, lineno }) => record(`exception: ${error?.stack ? describe(error) : `${message} ${filename}:${lineno}`}`));
  addEventListener("unhandledrejection", ({ reason }) => record(`exception: ${describe(reason)}`));
  addEventListener("beforeunload", (event) => globalThis.tabunukiCall && event.stopImmediatePropagation(), true);
})();
