import { send } from "./session.js";
import { navigationLimit } from "./settle.js";

export async function navigate(session, url) {
  const go = () => send(session.tab, "Page.navigate", { url }, navigationLimit);
  let result = await go();
  if (result.errorText === "net::ERR_ABORTED" && !result.isDownload) result = await go();
  if (!result.errorText) session.expected = result.loaderId === session.document ? null : result.loaderId;
  return { isDownload: result.isDownload, error: result.errorText };
}
