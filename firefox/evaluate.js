const permission = 'Firefox needs a permission to run code. Ask the user to click the Tabunuki icon and then "Allow" next to "Run code".';

const wrap = (body) => `(async () => {
  try {
    const result = await (${body}\n);
    return { text: typeof result === "string" ? result : JSON.stringify(result) ?? String(result) };
  } catch (error) {
    return { failure: error instanceof Error ? \`\${error.name}: \${error.message}\\n\${error.stack}\` : String(error) };
  }
})()`;

async function execute(tab, code) {
  const [answer] = await chrome.userScripts.execute({ target: { tabId: tab }, world: "MAIN", injectImmediately: true, js: [{ code }] });
  return answer;
}

export async function evaluate(tab, code) {
  if (!chrome.userScripts) throw new Error(permission);
  const expression = code.trim().replace(/;$/, "");
  let { result, error } = await execute(tab, wrap(`((value) => typeof value === "function" ? value() : value)((${expression}\n))`));
  if (error) {
    ({ result, error } = await execute(tab, code));
    if (!error) return typeof result === "string" ? result : JSON.stringify(result) ?? String(result);
    if (!/return not in function|await is only valid/.test(error.message)) throw new Error(String(error));
    ({ result, error } = await execute(tab, wrap(`(async () => {${code}\n})()`)));
    if (error) throw new Error(String(error));
  }
  if (result.failure) throw new Error(result.failure);
  return result.text;
}
