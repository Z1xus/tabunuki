import { isLimited } from "./access.js";
import { cut, pageLimit, text } from "./reply.js";
import { send, use } from "./session.js";

const cdp = ({ tab, method, params, limit = pageLimit }) =>
  use(tab, async () => {
    if (isLimited()) throw new Error("cdp is off because the user limits what agents can use.");
    return text(cut(JSON.stringify(await send(tab, method, params)), limit));
  });

export const extras = { cdp };
