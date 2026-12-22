import { collect, send } from "./session.js";

const previewOf = ({ description, properties }) => `${description} {${properties.map(({ name, value }) => `${name}: ${value}`).join(", ")}}`;

function describe({ method, type, args, exceptionDetails, entry }) {
  if (method === "Runtime.consoleAPICalled") {
    return `${type}: ${
      args.map(({ value, description, preview }) => preview ? previewOf(preview) : description ?? (typeof value === "string" ? value : JSON.stringify(value))).join(" ")
    }`;
  }
  if (method === "Runtime.exceptionThrown") return `exception: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`;
  return `${entry.level}: ${entry.text}${entry.url ? ` ${entry.url}` : ""}`;
}

export async function messages(tab) {
  const events = await collect(tab, ["Runtime.consoleAPICalled", "Runtime.exceptionThrown", "Log.entryAdded"], async () => {
    await Promise.all([send(tab, "Runtime.enable"), send(tab, "Log.enable")]);
    await Promise.all([send(tab, "Runtime.disable"), send(tab, "Log.disable")]);
  });
  return events.map(describe);
}

export const responseOf = async (tab, { id }) => (await send(tab, "Network.getResponseBody", { requestId: id })).body;
