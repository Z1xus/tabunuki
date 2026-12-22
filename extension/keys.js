const plain = "`1234567890-=[]\\;',./";
const shifted = '~!@#$%^&*()_+{}|:"<>?';
const codes = "Backquote Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal BracketLeft BracketRight Backslash Semicolon Quote Comma Period Slash".split(" ");
const keyCodes = [192, 49, 50, 51, 52, 53, 54, 55, 56, 57, 48, 189, 187, 219, 221, 220, 186, 222, 188, 190, 191];
const named = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  Escape: 27,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Insert: 45,
  Delete: 46,
  ...Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`F${index + 1}`, 112 + index])),
};
const aliases = { del: "Delete", down: "ArrowDown", esc: "Escape", left: "ArrowLeft", return: "Enter", right: "ArrowRight", up: "ArrowUp" };
export const isMac = navigator.platform.startsWith("Mac");
export const command = isMac ? 4 : 2;
const modifiers = { alt: 1, control: command, ctrl: command, meta: 4, cmd: 4, super: 4, shift: 8 };

function keyOf(name) {
  if (/^space$/i.test(name) || name === " ") return { key: " ", code: "Space", keyCode: 32, text: " " };
  const special = aliases[name.toLowerCase()] ?? Object.keys(named).find((key) => key.toLowerCase() === name.toLowerCase());
  if (special) return { key: special, code: special, keyCode: named[special], text: special === "Enter" ? "\r" : undefined };
  if (/^[a-z]$/i.test(name)) return { key: name, code: `Key${name.toUpperCase()}`, keyCode: name.toUpperCase().charCodeAt(0), text: name };
  const index = Math.max(plain.indexOf(name), shifted.indexOf(name));
  if (name.length === 1 && index >= 0) return { key: name, code: codes[index], keyCode: keyCodes[index], text: name };
  return null;
}

export function* keysOf(combinations) {
  for (const combination of combinations.trim().split(/\s+/)) {
    const parts = combination.split(/\+(?=.)/);
    const key = keyOf(parts.pop());
    const flags = parts.map((part) => modifiers[part.toLowerCase()]);
    if (!key || flags.includes(undefined)) throw new Error(`Unknown key ${JSON.stringify(combination)}. Use names such as Enter, Tab, ArrowDown or Control+A.`);
    yield { ...key, flags: flags.reduce((all, flag) => all | flag, 0) };
  }
}

export const keysFor = (text) =>
  Array.from(text.replaceAll("\r\n", "\n"), (character) => {
    const key = keyOf(character === "\n" ? "Enter" : character === "\t" ? "Tab" : character);
    return key ? { ...key, flags: /[A-Z]/.test(character) || shifted.includes(character) ? 8 : 0 } : { text: character };
  });
