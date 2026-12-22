import { command, isMac, keysFor, keysOf } from "./keys.js";
import { next, send } from "./session.js";

const macShortcuts = { a: "selectAll", c: "copy", v: "paste", x: "cut", z: "undo" };
const buttons = { left: 1, right: 2, middle: 4 };

function strike(tab, { key, code, keyCode, text, flags }) {
  const typed = flags & 7 ? undefined : text;
  const shortcut = isMac && flags === command && macShortcuts[key.toLowerCase()];
  const pressed = { key, code, windowsVirtualKeyCode: keyCode, modifiers: flags };
  return Promise.all([
    send(tab, "Input.dispatchKeyEvent", { ...pressed, text: typed, type: typed ? "keyDown" : "rawKeyDown", commands: shortcut ? [shortcut] : [] }),
    send(tab, "Input.dispatchKeyEvent", { ...pressed, type: "keyUp" }),
  ]);
}

export async function press(tab, combinations) {
  for (const key of keysOf(combinations)) await strike(tab, key);
}

export const insert = (tab, text) => send(tab, "Input.insertText", { text });

export const type = (tab, text) => Promise.all(keysFor(text).map((key) => (key.code ? strike(tab, key) : insert(tab, key.text))));

const mouse = (tab, type, { x, y }, options) => send(tab, "Input.dispatchMouseEvent", { type, x, y, ...options });

export const move = (tab, point) => mouse(tab, "mouseMoved", point);

export async function click(tab, point, button = "left", count = 1) {
  const sent = [move(tab, point)];
  const flags = point.background && button === "left" ? command : 0;
  for (let clickCount = 1; clickCount <= count; clickCount++) {
    sent.push(mouse(tab, "mousePressed", point, { button, buttons: buttons[button], clickCount, modifiers: flags }));
    sent.push(mouse(tab, "mouseReleased", point, { button, clickCount, modifiers: flags }));
  }
  await Promise.all(sent);
}

export async function drag(tab, from, to) {
  await send(tab, "Input.setInterceptDrags", { enabled: true });
  try {
    const along = (part) => mouse(tab, "mouseMoved", { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part }, { button: "left", buttons: 1 });
    await move(tab, from);
    await mouse(tab, "mousePressed", from, { button: "left", buttons: 1, clickCount: 1 });
    const intercepted = next(tab, "Input.dragIntercepted", 150);
    along(0.1);
    along(0.2);
    const dragged = await intercepted;
    if (dragged) for (const type of ["dragEnter", "dragOver", "drop"]) await send(tab, "Input.dispatchDragEvent", { type, x: to.x, y: to.y, data: dragged.data });
    else for (let part = 0.3; part < 1.1; part += 0.1) await along(Math.min(part, 1));
    await mouse(tab, "mouseReleased", to, { button: "left", clickCount: 1 });
  } finally {
    await send(tab, "Input.setInterceptDrags", { enabled: false });
  }
}
