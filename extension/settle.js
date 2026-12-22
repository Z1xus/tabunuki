import { checkSite } from "./access.js";
import { Unresponsive } from "./answer.js";
import { Blocked, run } from "./frames.js";

const quietTime = 50;
const pendingLimit = 1000;
const restlessLimit = 500;
export const navigationLimit = 30000;
const loadingLimit = 5000;
const awaited = new Set(["Document", "Fetch", "Script", "Stylesheet", "XHR"]);

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export async function settle(session, since, limit) {
  const start = Date.now();
  while (true) {
    checkSite(session.url);
    const page = await run(session.tab, 0, "activity").catch((error) => {
      if (error instanceof Unresponsive) throw error;
      return { quiet: 0, loading: !(error instanceof Blocked) };
    });
    const pending = [...session.requests.values()].filter((request) => !request.done && request.started >= since && awaited.has(request.type));
    const loading = page.loading && Date.now() - session.committed < loadingLimit;
    const navigating = session.expected || pending.some(({ navigation }) => navigation);
    const now = Date.now();
    if (now - start >= (navigating ? navigationLimit : loading ? loadingLimit : limit)) return;
    if (!navigating && !loading) {
      const calm = now - Math.max(since, session.lastRequest);
      const quiet = Math.min(page.quiet, calm);
      if (quiet >= (pending.length ? pendingLimit : quietTime) || !pending.length && calm >= restlessLimit) return;
    }
    await sleep(15);
  }
}
