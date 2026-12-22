import { receive } from "./files.js";

function file(chunk) {
  receive(chunk);
  return { content: [] };
}

export const extras = { file };
