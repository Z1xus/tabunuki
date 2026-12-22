import { find, hideBlocked, run, toPage } from "./frames.js";
import { picture } from "./picture.js";

const viewLimit = 1568;
const fullLimit = 16000;

export async function capture(session, { on, full, path }) {
  const { tab } = session;
  const type = path && !/\.jpe?g$/i.test(path) ? "png" : "jpeg";
  let area;
  if (on) {
    const found = await find(tab, on);
    if (!found.id) throw new Error(`Nothing matches ${JSON.stringify(on)}.`);
    area = await toPage(tab, found.frame, await run(tab, found.frame, "box", found.id));
  }
  const data = await hideBlocked(tab, () => picture(session, { type, area, tallest: full && fullLimit, widest: path || on ? undefined : viewLimit }));
  return { type: `image/${type}`, data };
}
