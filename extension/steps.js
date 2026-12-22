import { chooseFiles } from "./files.js";
import { find, run, toPage } from "./frames.js";
import * as input from "./input.js";
import { settle, sleep } from "./settle.js";

const coverLimit = 500;
const stepSettleLimit = 1000;

class Missing extends Error {}

async function until(deadline, attempt) {
  while (true) {
    try {
      const result = await attempt();
      if (result) return result;
    } catch (error) {
      if (error instanceof Missing || Date.now() > deadline) throw error;
    }
    await sleep(30);
  }
}

function locate({ tab, deadline }, target, wantsField) {
  if (!target) throw new Error('This step needs "on".');
  return until(deadline, async () => {
    const found = await find(tab, target, wantsField);
    if (found.id) return found;
    if (Date.now() > deadline) throw new Missing(`Nothing matches ${JSON.stringify(target)}. ${found.close.length ? `Closest: ${found.close.join(", ")}` : "Use look to see the page."}`);
  });
}

const problems = {
  gone: "is no longer on the page. Use look for new refs",
  hidden: "is hidden",
  disabled: "is disabled",
};

function check(found, result, deadline) {
  const problem = Object.keys(problems).find((key) => result[key]);
  if (problem && (problem === "gone" || Date.now() > deadline)) throw new Missing(`${found.text} ${problems[problem]}.`);
  return !problem;
}

async function aim(context, target, wantsField) {
  const found = await locate(context, target, wantsField);
  const patience = Date.now() + coverLimit;
  const point = await until(context.deadline, async () => {
    const result = await run(context.tab, found.frame, "point", found.id);
    return check(found, result, context.deadline) && (!result.cover || Date.now() > patience) && result;
  });
  return { ...found, ...(await toPage(context.tab, found.frame, point)) };
}

async function click(context, { on, button, count }) {
  const target = await aim(context, on);
  if (target.cover) {
    await run(context.tab, target.frame, "press", target.id);
    return `Clicked ${target.text}, ${target.cover}`;
  }
  await input.click(context.tab, target, button, count);
  return `Clicked ${target.text}`;
}

async function fill(context, { on, value }) {
  if (value === undefined) throw new Error('fill needs "value".');
  const { tab, deadline } = context;
  const found = await locate(context, on, true);
  const plan = await until(deadline, async () => {
    const result = await run(tab, found.frame, "prepareFill", found.id, value);
    return check(found, result, deadline) && result;
  });
  if (plan.problem) throw new Error(`${found.text} ${plan.problem}.`);
  if (plan.toggle) await click(context, { on: `f${found.frame}e${found.id}` });
  if (plan.insert) await (value === "" ? input.press(tab, "Delete") : input.insert(tab, String(value)));
  return `Filled ${found.text}${await run(tab, found.frame, "state", found.id)}`;
}

async function type(context, { on, value }) {
  if (value === undefined) throw new Error('type needs "value".');
  const target = on && (await click(context, { on }));
  await input.type(context.tab, String(value));
  return `${target ? `${target}, typed` : "Typed"} ${JSON.stringify(value)}`;
}

async function press(context, { on, value }) {
  if (on) {
    const found = await locate(context, on, true);
    if (!(await run(context.tab, found.frame, "focus", found.id))) throw new Error(`${found.text} cannot receive keys.`);
  }
  await input.press(context.tab, String(value));
  return `Pressed ${value}`;
}

async function hover(context, { on }) {
  const target = await aim(context, on);
  await input.move(context.tab, target);
  return `Hovered ${target.text}`;
}

async function scroll(context, { on, value }) {
  const found = on ? await locate(context, on) : { frame: 0, id: 0, text: "page" };
  return `Scrolled ${found.text}${await run(context.tab, found.frame, "scroll", found.id, value ?? null)}`;
}

async function drag(context, { on, to }) {
  await aim(context, to);
  const from = await aim(context, on);
  const target = await aim(context, to);
  await input.drag(context.tab, from, target);
  return `Dragged ${from.text} to ${target.text}`;
}

async function upload(context, { on, files }) {
  if (!files?.length) throw new Error('upload needs "files".');
  const { tab, transfer } = context;
  const found = await locate(context, on, true);
  const hasPicker = await chooseFiles({ tab, frame: found.frame, transfer }, files, async () => {
    const point = await run(tab, found.frame, "point", found.id);
    if (point.hidden || point.cover) await run(tab, found.frame, "press", found.id);
    else await click(context, { on: `f${found.frame}e${found.id}` });
  });
  if (!hasPicker) throw new Error(`${found.text} did not open a file picker.`);
  return `Uploaded ${files.join(", ")}`;
}

async function wait(context, { on, gone, ms }) {
  if (!on) {
    await sleep(ms ?? 1000);
    return `Waited ${ms ?? 1000} ms`;
  }
  return until(context.deadline, async () => {
    const found = await find(context.tab, on);
    const present = found.id && await run(context.tab, found.frame, "exists", found.id);
    if (gone ? !present : present) return gone ? `${on} is gone` : `Found ${found.text}`;
    if (Date.now() > context.deadline) throw new Missing(gone ? `${on} is still there.` : `Nothing matches ${JSON.stringify(on)}.`);
  });
}

const kinds = { click, drag, fill, hover, press, scroll, type, upload, wait };
const changesPage = new Set(["click", "drag", "press", "upload"]);

export async function perform(session, step, { patience, transfer }) {
  const kind = kinds[step.do];
  if (!Object.hasOwn(kinds, step.do)) throw new Error(`Unknown step ${JSON.stringify(step.do)}. Use ${Object.keys(kinds).join(", ")}.`);
  const start = Date.now();
  const report = await kind({ tab: session.tab, deadline: start + patience, transfer }, step);
  if (changesPage.has(step.do)) await settle(session, start, stepSettleLimit);
  return report;
}
