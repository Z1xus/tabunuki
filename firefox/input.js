import { run } from "./frames.js";
import { keysFor, keysOf } from "./keys.js";

const dragSteps = 10;

async function focusedFrame(tab) {
  let frame = 0;
  for (let next = 0; next !== null; next = await run(tab, frame, "activeFrame")) frame = next;
  return frame;
}

export async function press(tab, combinations) {
  for (const key of keysOf(combinations)) await run(tab, await focusedFrame(tab), "strike", [key]);
}

export const insert = async (tab, text) => run(tab, await focusedFrame(tab), "insert", text);

export const type = async (tab, text) => run(tab, await focusedFrame(tab), "strike", keysFor(text));

export const move = (tab, { frame, id }) => run(tab, frame, "hover", id);

export const click = (tab, { frame, id }, button = "left", count = 1) => run(tab, frame, "tap", id, button, count);

export async function drag(tab, from, to) {
  if (from.frame !== to.frame) throw new Error("Firefox can't drag from one frame to another.");
  await run(tab, from.frame, "grab", from.id);
  try {
    for (let step = 1; step <= dragSteps; step++) await run(tab, to.frame, "pull", to.id, step / dragSteps);
  } finally {
    await run(tab, to.frame, "drop");
  }
}
