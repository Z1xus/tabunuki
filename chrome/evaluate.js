import { send } from "./session.js";

async function run(tab, code, timeout) {
  const evaluate = (expression, replMode, returnByValue) =>
    send(tab, "Runtime.evaluate", { expression, replMode, returnByValue, objectGroup: "eval", awaitPromise: true, userGesture: true, timeout }, timeout + 1000);
  const failedToParse = ({ exceptionDetails }) => exceptionDetails?.scriptId && exceptionDetails.exception?.className === "SyntaxError";
  const expression = code.trim().replace(/;$/, "");
  const value = await evaluate(`await ((v) => typeof v === "function" ? v() : v)((${expression}\n))`, true, true);
  if (!failedToParse(value)) return value;
  const answer = await evaluate(code, true, false);
  if (failedToParse(answer)) return evaluate(`(async () => {${code}\n})()`, false, true);
  const { objectId } = answer.result;
  if (answer.exceptionDetails || !objectId) return answer;
  return send(tab, "Runtime.callFunctionOn", { objectId, functionDeclaration: "function () { return this }", awaitPromise: true, returnByValue: true }, timeout + 1000);
}

export async function evaluate(tab, code, timeout) {
  try {
    const { result, exceptionDetails } = await run(tab, code, timeout);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.exception?.value ?? exceptionDetails.text);
    return typeof result.value === "string" ? result.value : JSON.stringify(result.value) ?? result.unserializableValue ?? "undefined";
  } finally {
    send(tab, "Runtime.releaseObjectGroup", { objectGroup: "eval" }).catch(() => {});
  }
}
