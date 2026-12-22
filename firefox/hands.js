(() => {
  const { hitAt, point, resolve, setValue } = globalThis.tabunuki;
  const buttons = { left: { button: 0, buttons: 1 }, middle: { button: 1, buttons: 4 }, right: { button: 2, buttons: 2 } };
  const focusable = "a[href], area[href], audio[controls], button, details > summary, iframe, input, select, textarea, video[controls], [contenteditable]:not([contenteditable=false]), [tabindex]";
  const plainInputs = new Set(["email", "number", "password", "search", "tel", "text", "url"]);
  const pickerPatience = 1000;
  const lineHeight = 40;
  let hovered = null;
  let held = null;
  let picker = null;
  let release = null;

  function focused() {
    let element = document.activeElement;
    for (let shadow; (shadow = element?.openOrClosedShadowRoot) && shadow.activeElement;) element = shadow.activeElement;
    return element ?? document.body;
  }

  const placeOf = async (id) => {
    const place = await point(id);
    return { place, element: place.cover ? resolve(id) : hitAt(place.x, place.y) };
  };

  const at = ({ x, y }, options) => ({
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    clientX: x,
    clientY: y,
    screenX: x + mozInnerScreenX,
    screenY: y + mozInnerScreenY,
    ...options,
  });
  const mouse = (element, type, place, options) => element.dispatchEvent(new MouseEvent(type, at(place, options)));
  const pointer = (element, type, place, options) => element.dispatchEvent(new PointerEvent(`pointer${type}`, at(place, { pointerId: 0, pointerType: "mouse", isPrimary: true, button: -1, ...options, detail: 0 })));

  function both(element, type, place, options) {
    pointer(element, type, place, options);
    if (type !== "move" || !held?.canceled) mouse(element, `mouse${type}`, place, options);
  }

  function ancestorsOf(element) {
    const ancestors = [];
    for (; element; element = element.parentElement) ancestors.push(element);
    return ancestors;
  }

  function move(element, place, options) {
    if (hovered !== element) {
      const [left, entered] = [ancestorsOf(hovered), ancestorsOf(element)];
      if (hovered) both(hovered, "out", place, { relatedTarget: element, ...options });
      for (const item of left) if (!entered.includes(item)) both(item, "leave", place, { relatedTarget: element, bubbles: false, cancelable: false, composed: false, ...options });
      both(element, "over", place, { relatedTarget: hovered, ...options });
      for (const item of entered.reverse()) if (!left.includes(item)) both(item, "enter", place, { relatedTarget: hovered, bubbles: false, cancelable: false, composed: false, ...options });
      hovered = element;
    }
    both(element, "move", place, options);
  }

  function pressDown(element, place, options) {
    if (!pointer(element, "down", place, options)) return false;
    if (mouse(element, "mousedown", place, options)) {
      const target = element.closest(focusable);
      if (target) target.focus({ preventScroll: true });
      else focused().blur();
    }
    return true;
  }

  function pressUp(element, place, options, canceled) {
    pointer(element, "up", place, options);
    if (!canceled) mouse(element, "mouseup", place, options);
  }

  function activate(element, place = { x: 0, y: 0 }, options = {}) {
    if (!mouse(element, "click", place, options)) return;
    const link = element.closest("a[href], area[href]");
    const opensTab = link && !link.hasAttribute("download") && !/^(_self|_top|_parent)?$/i.test(link.target) && !document.getElementsByName(link.target).length;
    if (opensTab) chrome.runtime.sendMessage({ opens: link.href });
  }

  async function tap(id, name, count) {
    const { place, element } = await placeOf(id);
    const { button, buttons: held } = buttons[name];
    move(element, place);
    for (let detail = 1; detail <= count; detail++) {
      const canceled = !pressDown(element, place, { button, buttons: held, detail });
      pressUp(element, place, { button, detail }, canceled);
      if (name === "left") activate(element, place, { detail });
      else mouse(element, name === "right" ? "contextmenu" : "auxclick", place, { button, detail });
    }
    if (name === "left" && count === 2) mouse(element, "dblclick", place, { detail: 2 });
  }

  async function hover(id) {
    const { place, element } = await placeOf(id);
    move(element, place);
  }

  const drag = (element, type) => element.dispatchEvent(new DragEvent(type, at(held.place, { dataTransfer: held.transfer })));

  async function grab(id) {
    const { place, element } = await placeOf(id);
    held = { element, place, start: place, over: element };
    move(element, place);
    held.canceled = !pressDown(element, place, { button: 0, buttons: 1, detail: 1 });
    if (held.canceled) return;
    const source = element.closest("[draggable=true], a[href]:not([draggable=false]), img:not([draggable=false])");
    if (!source) return;
    held.transfer = new DataTransfer();
    if (drag(source, "dragstart")) held.source = source;
  }

  async function pull(id, part) {
    const goal = await point(id);
    const { start, source } = held;
    held.place = { x: start.x + (goal.x - start.x) * part, y: start.y + (goal.y - start.y) * part };
    const over = hitAt(held.place.x, held.place.y) ?? held.element;
    if (!source) move(over, held.place, { buttons: 1 });
    else if (part === 1) {
      drag(over, "dragenter");
      held.accepted = !drag(over, "dragover");
    }
    held.over = over;
  }

  function drop() {
    if (!held) return;
    const { source, over, place, accepted } = held;
    if (!source) pressUp(over, place, { button: 0, detail: 1 }, held.canceled);
    else {
      if (accepted) drag(over, "drop");
      drag(source, "dragend");
    }
    held = null;
  }

  const isInput = (element) => element.localName === "textarea" || element.localName === "input" && plainInputs.has(element.type);
  const isField = (element) => isInput(element) || element.isContentEditable;
  const edit = (command, value) => document.execCommand(command, false, value);
  const insert = (text) => void edit("insertText", text);

  function submit(element) {
    element.dispatchEvent(new Event("change", { bubbles: true }));
    if (!element.form) return;
    const fields = [...element.form.elements];
    const button = fields.find(({ type }) => type === "submit" || type === "image");
    if (button) {
      if (!button.matches(":disabled")) activate(button);
    } else if (fields.filter(isInput).length === 1) element.form.requestSubmit();
  }

  function enter(element, isShifted) {
    if (element.isContentEditable) edit(isShifted ? "insertLineBreak" : "insertParagraph");
    else if (element.localName === "textarea") insert("\n");
    else if (element.localName === "input" && !["button", "file", "image", "reset", "submit"].includes(element.type)) submit(element);
    else if (element.matches("a[href], area[href], button, input, summary")) activate(element);
  }

  function moveFocus(direction) {
    const stops = [...document.querySelectorAll(focusable)].filter((element) => element.tabIndex >= 0 && !element.matches(":disabled") && element.checkVisibility({ visibilityProperty: true }));
    const index = stops.indexOf(focused());
    const next = stops.at(index < 0 && direction < 0 ? -1 : (index + direction) % stops.length);
    next?.focus();
    if (next && isInput(next)) next.select();
  }

  function moveCaret(element, key, isShifted) {
    const isBack = key === "ArrowLeft" || key === "ArrowUp" || key === "Home";
    if (element.isContentEditable) {
      const unit = { ArrowLeft: "character", ArrowRight: "character", ArrowUp: "line", ArrowDown: "line" }[key] ?? "lineboundary";
      return getSelection().modify(isShifted ? "extend" : "move", isBack ? "backward" : "forward", unit);
    }
    const { selectionStart: start, selectionEnd: end, value } = element;
    if (start === null) return;
    const edge = isBack ? start : end;
    const isStep = key === "ArrowLeft" || key === "ArrowRight";
    const caret = !isStep ? (isBack ? 0 : value.length) : start !== end && !isShifted ? edge : Math.max(0, edge + (isBack ? -1 : 1));
    element.setSelectionRange(isShifted && !isBack ? start : caret, isShifted && isBack ? end : caret);
  }

  function shift(element, key) {
    if (element.type === "number" && (key === "ArrowLeft" || key === "ArrowRight")) return;
    if (element.localName === "select") {
      const option = element.options[element.selectedIndex + (key === "ArrowUp" || key === "ArrowLeft" ? -1 : 1)];
      if (option) setValue(element, option.value);
      return;
    }
    const copy = element.cloneNode();
    if (key === "ArrowUp" || key === "ArrowRight") copy.stepUp();
    else copy.stepDown();
    setValue(element, copy.value);
  }

  function scrollWith(key) {
    const top =
      { ArrowUp: -lineHeight, ArrowDown: lineHeight, PageUp: -innerHeight * 0.9, PageDown: innerHeight * 0.9, " ": innerHeight * 0.9, Home: -document.scrollingElement.scrollHeight, End: document.scrollingElement.scrollHeight }[key];
    if (top) scrollBy({ top, behavior: "instant" });
  }

  function takeEffect(element, { key, text, flags }) {
    const isShifted = Boolean(flags & 8);
    if (flags & 7) {
      const command = { a: "selectAll", z: isShifted ? "redo" : "undo" }[key.toLowerCase()];
      if (command) edit(command);
    } else if (key === "Tab") moveFocus(isShifted ? -1 : 1);
    else if (key === "Enter") enter(element, isShifted);
    else if (key === "Escape") document.querySelector("dialog:modal")?.requestClose();
    else if (key === "Backspace" || key === "Delete") edit(key === "Delete" ? "forwardDelete" : "delete");
    else if (/^Arrow/.test(key) && element.matches("select, input[type=range], input[type=number]:not([readonly])")) shift(element, key);
    else if (isField(element)) {
      if (text) insert(text);
      else if (/^Arrow|^Home$|^End$/.test(key)) moveCaret(element, key, isShifted);
    } else if (key === " " && element.matches("button, input, summary")) activate(element);
    else scrollWith(key);
  }

  function strike(keys) {
    for (const { key, code, keyCode, text, flags } of keys) {
      if (!code) {
        insert(text);
        continue;
      }
      const element = focused();
      const init = { key, code, keyCode, bubbles: true, cancelable: true, composed: true, view: window, altKey: Boolean(flags & 1), ctrlKey: Boolean(flags & 2), metaKey: Boolean(flags & 4), shiftKey: Boolean(flags & 8) };
      const charCode = text && !(flags & 7) ? text.charCodeAt(0) : 0;
      const isTaken = !element.dispatchEvent(new KeyboardEvent("keydown", init)) || charCode && !element.dispatchEvent(new KeyboardEvent("keypress", { ...init, charCode, keyCode: charCode }));
      if (!isTaken) takeEffect(element, { key, text, flags });
      focused().dispatchEvent(new KeyboardEvent("keyup", init));
    }
  }

  function activeFrame() {
    const element = focused();
    return /^i?frame$/.test(element.localName) ? chrome.runtime.getFrameId(element) : null;
  }

  function catchPicker() {
    const { prototype } = window.wrappedJSObject.HTMLInputElement;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, "click");
    const { click } = prototype;
    const onClick = (event) => {
      const [input] = event.composedPath();
      if (input.type !== "file") return;
      picker = input;
      event.preventDefault();
    };
    exportFunction(
      function () {
        if (this.type === "file") picker = this;
        else click.call(this);
      },
      prototype,
      { defineAs: "click" },
    );
    addEventListener("click", onClick, true);
    release = () => {
      removeEventListener("click", onClick, true);
      if (descriptor) Object.defineProperty(prototype, "click", descriptor);
      else delete prototype.click;
    };
  }

  function releasePicker() {
    picker = null;
    release?.();
    release = null;
  }

  async function giveFiles(files) {
    if (!picker) await new Promise((done) => setTimeout(done, pickerPatience));
    const input = picker;
    releasePicker();
    if (!input) return false;
    const transfer = new DataTransfer();
    for (const { name, type, data } of files) transfer.items.add(new File([Uint8Array.fromBase64(data)], name, { type }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  const view = () => ({ width: innerWidth, height: innerHeight, full: document.documentElement.scrollHeight, left: scrollX, top: scrollY, ratio: devicePixelRatio });

  Object.assign(globalThis.tabunuki, { activeFrame, catchPicker, drop, giveFiles, grab, hover, insert, pull, releasePicker, strike, tap, view });
})();
