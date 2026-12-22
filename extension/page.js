(() => {
  const widgets = new Set(
    "button checkbox combobox gridcell link listbox menuitem menuitemcheckbox menuitemradio option radio searchbox slider spinbutton switch tab textbox treeitem".split(" "),
  );
  const tags = { AUDIO: "audio", BUTTON: "button", CANVAS: "canvas", SELECT: "select", SUMMARY: "button", TEXTAREA: "textbox", VIDEO: "video" };
  const inputs = { button: "button", checkbox: "checkbox", file: "file", image: "button", radio: "radio", range: "slider", reset: "button", submit: "button" };
  const skipped = new Set(["HEAD", "NOSCRIPT", "SCRIPT", "STYLE", "TEMPLATE", "svg"]);
  const typed = new Set(["textbox", "searchbox", "spinbutton"]);
  const fields = new Set([...typed, "checkbox", "combobox", "file", "listbox", "radio", "select", "slider", "switch"]);
  const longName = 120;

  const known = new Map();
  const ids = new WeakMap();
  let nextId = 1;
  let shown = [];
  let texts = [];
  let withLinks = false;
  let changed = performance.now();

  new MutationObserver(() => (changed = performance.now())).observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: ["aria-expanded", "class", "disabled", "hidden", "href", "open", "src", "value"],
  });

  const flat = (text) => text.replace(/\s+/g, " ").trim();
  const shadowOf = (element) => (chrome.dom ? chrome.dom.openOrClosedShadowRoot(element) : element.openOrClosedShadowRoot);
  const parentOf = (node) => node.assignedSlot ?? node.parentNode ?? node.host;
  const holds = (element, node) => {
    while (node && node !== element) node = parentOf(node);
    return Boolean(node);
  };
  const isVisible = (element) => {
    const box = element.getBoundingClientRect();
    return element.checkVisibility({ visibilityProperty: true }) && box.width > 0 && box.height > 0;
  };

  function childrenOf(element) {
    if (element.localName === "slot") {
      const assigned = element.assignedNodes();
      if (assigned.length) return assigned;
    }
    return (shadowOf(element) ?? element).childNodes;
  }

  function roleOf(element, style) {
    const role = element.getAttribute("role");
    if (widgets.has(role)) return role;
    if (element.localName === "input") return inputs[element.type] ?? "textbox";
    if (element.localName === "a" && element.href) return "link";
    if (tags[element.tagName]) return tags[element.tagName];
    if (element.isContentEditable && !element.parentElement?.isContentEditable) return "textbox";
    if (element.localName === "label" || element === document.body || element === document.documentElement) return null;
    if (element.hasAttribute("onclick")) return "clickable";
    const parent = element.parentElement;
    return style.cursor === "pointer" && parent && getComputedStyle(parent).cursor !== "pointer" ? "clickable" : null;
  }

  function nameOf(element, content) {
    const labelledBy = element.getAttribute("aria-labelledby")?.split(/\s+/).map((id) => element.getRootNode().getElementById?.(id)?.textContent ?? "").join(" ");
    const labels = [...(element.labels ?? [])].map((label) => {
      if (!label.contains(element) || !element.textContent) return label.textContent;
      const range = document.createRange();
      range.selectNodeContents(label);
      range.setEndBefore(element);
      const start = range.toString();
      return start + label.textContent.slice(start.length + element.textContent.length);
    }).join(" ");
    const button = element.localName === "input" && inputs[element.type] === "button" ? element.value : "";
    const candidates = [element.ariaLabel, labelledBy, labels, button, content, element.placeholder, element.title, element.alt, element.name];
    return candidates.map((text) => flat(text ?? "")).find(Boolean) ?? "";
  }

  function stateOf(element, role) {
    let state = "";
    if (role === "select") {
      const options = [...element.options].map((option) => flat(option.label));
      const rest = options.length > 12 ? `, ${options.length - 12} more` : "";
      state += ` = ${JSON.stringify(flat(element.selectedOptions[0]?.label ?? ""))} (${options.slice(0, 12).join(", ")}${rest})`;
    } else if (element.type === "password") {
      state += element.value ? " filled" : "";
    } else if (typed.has(role) || role === "slider" || element.localName === "input" && role === "combobox") {
      const value = element.value ?? element.innerText;
      if (value) state += ` = ${JSON.stringify(value.length > 500 ? `${value.slice(0, 500)}…` : value)}`;
    } else if (role === "file") {
      state += [...element.files].map((file) => ` ${file.name}`).join(",");
    }
    if (element.checked || element.ariaChecked === "true") state += " checked";
    if (element.ariaSelected === "true") state += " selected";
    if (element.ariaExpanded) state += element.ariaExpanded === "true" ? " expanded" : " collapsed";
    if (element.ariaCurrent && element.ariaCurrent !== "false") state += " current";
    if (isDisabled(element)) state += " disabled";
    if (withLinks && role === "link" && element.href) state += ` ${element.origin === location.origin ? element.href.slice(location.origin.length) : element.href}`;
    return state;
  }

  const isDisabled = (element) => element.matches(":disabled") || element.ariaDisabled === "true";

  function refer(element, role, name) {
    if (!ids.has(element)) ids.set(element, nextId++);
    const id = ids.get(element);
    known.set(id, { element: new WeakRef(element), role, name });
    shown.push(id);
    return id;
  }

  function token(element, role, content) {
    const isField = fields.has(role) || role === "canvas";
    const text = isField ? "" : content.trim();
    const inline = !text.includes("\n") && !text.includes("\u0001") && text.length <= longName;
    const name = nameOf(element, isField ? "" : inline ? text : flat(element.textContent).slice(0, longName));
    const id = refer(element, role, name);
    const label = inline || element.ariaLabel ? ` ${JSON.stringify(name)}` : "";
    return `[\u0001e${id} ${role}${name ? label : ""}${stateOf(element, role)}]${inline ? "" : ` ${text}`}`;
  }

  function render(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = node.parentElement;
      if (!node.data.trim()) return " ";
      const style = parent && getComputedStyle(parent);
      if (style?.visibility !== "visible" && style) return "";
      texts.push(node);
      return style?.whiteSpaceCollapse === "preserve" ? node.data : node.data.replace(/\s+/g, " ");
    }
    if (node.nodeType !== Node.ELEMENT_NODE || skipped.has(node.tagName)) return "";
    const style = getComputedStyle(node);
    if (style.display === "none" || style.display !== "contents" && !node.checkVisibility()) return "";
    if (node.localName === "iframe" || node.localName === "frame") return `\n\u0002${frameKey(node)} ${node.src}\n`;
    if (node.localName === "br") return "\n";
    if (node.localName === "img") return node.alt && style.visibility === "visible" ? `[image ${JSON.stringify(flat(node.alt))}]` : "";

    const role = style.visibility === "visible" ? roleOf(node, style) : null;
    const isLeaf = role && (typed.has(role) || role === "select" || node.localName === "input");
    let content = isLeaf ? "" : Array.from(childrenOf(node), render).join("");
    if (role) content = role === "link" ? token(node, role, content) : `\n${token(node, role, content)}\n`;
    else if (node.localName === "label" && node.control && !isVisible(node.control)) content = `\n${token(node.control, roleOf(node.control, style), content)}\n`;
    else if (node.localName === "label" && node.control && !content.includes("\u0001")) return "";
    else if (/^h[1-6]$/.test(node.localName) && content.trim()) content = `${"#".repeat(node.localName[1])} ${content.trim()}`;

    if (style.display === "table-cell") return `${content.trim()}\t`;
    return style.display.startsWith("inline") || style.display === "contents" ? content : `\n${content}\n`;
  }

  function renderPage() {
    shown = [];
    texts = [];
    const root = document.body ?? document.documentElement;
    return root ? render(root).split("\n").map((line) => line.replace(/[^\S\t]+/g, " ").replaceAll("][", "] [").trim()).filter(Boolean) : [];
  }

  const allFrames = (root) =>
    [...root.querySelectorAll("*")].flatMap((element) => {
      if (element.localName === "iframe" || element.localName === "frame") return [element];
      const shadow = shadowOf(element);
      return shadow ? allFrames(shadow) : [];
    });

  function positionIn(host, frame) {
    for (let index = 0; index < host.length; index++) if (host[index] === frame) return index;
    return -1;
  }

  const frameKey = (element) => chrome.runtime.getFrameId?.(element) ?? positionIn(window, element.contentWindow);
  const ownKey = () => chrome.runtime.getFrameId?.(window) ?? positionIn(parent, window);

  const isLoading = () => document.readyState === "loading";

  function look(firstId, links) {
    nextId = Math.max(nextId, firstId);
    withLinks = links;
    const lines = renderPage();
    withLinks = false;
    return { lines, nextId, key: ownKey(), url: location.href, title: document.title, loading: isLoading() };
  }

  function query(selector) {
    const search = (root) => {
      const found = [...root.querySelectorAll(selector)];
      for (const element of root.querySelectorAll("*")) {
        const shadow = shadowOf(element);
        if (shadow) found.push(...search(shadow));
      }
      return found;
    };
    try {
      return search(document);
    } catch {
      return [];
    }
  }

  function aliasesOf(id) {
    const { element, name } = known.get(id);
    const node = element.deref();
    return [name, node.placeholder, node.title, node.name, node.id].filter((text) => typeof text === "string" && text).map((text) => text.toLowerCase());
  }

  function find(firstId, target, wantsField) {
    nextId = Math.max(nextId, firstId);
    const answer = (rank, matches) => ({ rank, id: matches[0], count: matches.length, nextId, text: describe(matches[0]) });
    const bySelector = () => {
      const elements = query(target);
      const visible = elements.filter(isVisible);
      return (visible.length ? visible : elements).map((element) => {
        const role = roleOf(element, getComputedStyle(element)) ?? element.localName;
        return refer(element, role, nameOf(element, element.textContent).slice(0, longName));
      });
    };
    if (/^[#.[*]|\w[#.[:]\w|[>\]]/.test(target)) {
      const matches = bySelector();
      if (matches.length) return answer(0, matches);
    }

    renderPage();
    const [, role, quoted] = target.match(/^(\w+) "(.*)"$/) ?? [];
    const wanted = flat(quoted ?? target).toLowerCase();
    const candidates = shown.filter((id) => !role || known.get(id).role === role);
    const suits = (id) => fields.has(known.get(id).role) === wantsField;
    const sorted = (ids) => [...ids.filter(suits), ...ids.filter((id) => !suits(id))];
    const exact = sorted(candidates.filter((id) => aliasesOf(id).includes(wanted)));
    if (exact.length) return answer(suits(exact[0]) ? 0 : 1, exact);

    const selected = bySelector();
    if (selected.length) return answer(2, selected);

    const partial = sorted(candidates.filter((id) => aliasesOf(id).some((alias) => alias.includes(wanted))));
    if (partial.length) return answer(suits(partial[0]) ? 3 : 4, partial);

    const text = texts.filter((node) => node.isConnected && flat(node.data).toLowerCase().includes(wanted));
    if (text.length) return answer(5, text.map(({ parentElement }) => refer(parentElement, "text", flat(parentElement.textContent).slice(0, longName))));

    const words = wanted.split(/\W+/).filter((word) => word.length > 2);
    const close = shown.filter((id) => aliasesOf(id).some((alias) => words.some((word) => alias.includes(word))));
    return { nextId, close: close.slice(0, 5).map(describe) };
  }

  function describe(id) {
    const { role, name } = known.get(id);
    return `\u0001e${id} ${role}${name ? ` ${JSON.stringify(name)}` : ""}`;
  }

  function resolve(id) {
    const entry = known.get(id);
    if (!entry) return null;
    const element = entry.element.deref();
    if (element?.isConnected) return element;
    renderPage();
    const same = shown.filter((other) => known.get(other).role === entry.role && known.get(other).name === entry.name);
    if (same.length !== 1) return null;
    known.set(id, known.get(same[0]));
    return known.get(id).element.deref();
  }

  function hitAt(x, y) {
    let hit = document.elementFromPoint(x, y);
    for (let shadow = hit && shadowOf(hit); shadow; shadow = shadowOf(hit)) {
      const inner = shadow.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    return hit;
  }

  function coverAt(x, y) {
    const cover = hitAt(x, y);
    return cover ? `under ${cover.localName} ${JSON.stringify(flat(cover.textContent).slice(0, 60))}` : "outside the visible page";
  }

  function freePoint(element) {
    const boxes = [...element.getClientRects()].filter((box) => box.width && box.height).sort((a, b) => b.width * b.height - a.width * a.height);
    for (const box of boxes.slice(0, 3)) {
      for (const [across, down] of [[0.5, 0.5], [0.5, 0.2], [0.5, 0.8], [0.1, 0.5], [0.9, 0.5]]) {
        const x = box.left + box.width * across;
        const y = box.top + box.height * down;
        const hit = hitAt(x, y);
        if (hit && holds(element, hit)) return { x, y };
      }
    }
    return null;
  }

  const frame = () =>
    new Promise((done) => {
      if (document.hidden) return done();
      requestAnimationFrame(done);
      setTimeout(done, 50);
    });

  async function stop(element) {
    for (let before = "", count = 0; count < 20; count++) {
      const { x, y } = element.getBoundingClientRect();
      if (before === `${x},${y}`) return;
      before = `${x},${y}`;
      await frame();
    }
  }

  async function point(id) {
    const target = resolve(id);
    if (!target) return { gone: true };
    const element = isVisible(target) ? target : [...(target.labels ?? []), ...target.querySelectorAll("*")].find(isVisible);
    if (!element) return { hidden: true };
    if (isDisabled(target)) return { disabled: true };
    if (document.getAnimations().length) await stop(element);
    let free = freePoint(element);
    if (!free) {
      element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      await stop(element);
      free = freePoint(element);
    }
    if (free) {
      const link = element.closest("a[href], area[href]");
      const handler = element.closest("[onclick]")?.getAttribute("onclick");
      const background = link?.target.toLowerCase() === "_blank" || /\bwindow\.open\s*\(/.test(handler);
      return { ...free, background };
    }
    const box = element.getBoundingClientRect();
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    return { x, y, cover: coverAt(x, y) };
  }

  function box(id) {
    const element = resolve(id);
    element.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  }

  async function fromFrame(key, url, area) {
    const { width = 0, height = 0 } = area;
    const element = allFrames(document).filter((item) => frameKey(item) === key).sort((a, b) => (b.src === url) - (a.src === url))[0];
    const style = getComputedStyle(element);
    const locate = () => {
      const box = element.getBoundingClientRect();
      const sx = box.width / element.offsetWidth;
      const sy = box.height / element.offsetHeight;
      const x = box.left + (element.clientLeft + parseFloat(style.paddingLeft) + area.x) * sx;
      const y = box.top + (element.clientTop + parseFloat(style.paddingTop) + area.y) * sy;
      return { ...area, x, y, width: width * sx, height: height * sy };
    };
    const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
    const isFree = (box) => box.x >= 0 && box.y >= 0 && box.x + box.width <= innerWidth && box.y + box.height <= innerHeight && hitAt(...middle(box)) === element;
    let found = locate();
    if (!isFree(found)) {
      element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const [left, top] = middle(locate());
      scrollBy({ left: left - innerWidth / 2, top: top - innerHeight / 2, behavior: "instant" });
      await frame();
      await frame();
      found = locate();
    }
    return isFree(found) ? found : { ...found, cover: area.cover ?? coverAt(...middle(found)) };
  }

  function setValue(element, value) {
    const { set } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value");
    set.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }

  const editable = "input:not([type=hidden]), textarea, select, [contenteditable]:not([contenteditable=false])";

  function prepareFill(id, value) {
    const target = resolve(id);
    if (!target) return { gone: true };
    const element = target.matches(editable) || target.isContentEditable ? target : target.control ?? target.querySelector(editable) ?? target;
    if (isDisabled(element)) return { disabled: true };
    const role = roleOf(element, getComputedStyle(element));
    if (["checkbox", "menuitemcheckbox", "radio", "switch"].includes(role)) {
      const isChecked = element.checked ?? element.ariaChecked === "true";
      return { toggle: isChecked !== (value === true || /^(true|on|yes|checked|1)$/i.test(value)) };
    }
    const text = String(value);
    if (element.readOnly) return { problem: "is read-only. Click it instead" };
    if (element.localName === "select") {
      const options = [...element.options];
      const wanted = text.toLowerCase();
      const option = options.find((item) => item.value === text || flat(item.label) === text) ??
        options.find((item) => flat(item.label).toLowerCase() === wanted) ??
        options.find((item) => flat(item.label).toLowerCase().includes(wanted));
      if (!option) return { problem: `has no option ${JSON.stringify(text)}. Options: ${options.map((item) => flat(item.label)).join(", ")}` };
      element.focus();
      setValue(element, option.value);
      return { set: true };
    }
    if (element.localName === "input" && ["color", "date", "datetime-local", "month", "number", "range", "time", "week"].includes(element.type)) {
      const input = element.cloneNode();
      input.value = text;
      if (text && !input.value) {
        if (element.type === "number") return { problem: "takes only numbers" };
        const example = { date: "2026-01-31", time: "14:30" }[element.type] ?? "the HTML value";
        return { problem: `did not accept ${JSON.stringify(text)}. Use the ${element.type} format, such as ${example}` };
      }
      if (element.type !== "number") {
        element.focus();
        setValue(element, text);
        return { set: true };
      }
    }
    if (!element.isContentEditable && !element.matches("input, textarea")) return { problem: "is not a field. Click it, then click the option you want" };
    element.scrollIntoView({ block: "nearest", behavior: "instant" });
    if (!focus(id, element)) return { problem: "cannot receive input" };
    if (element.isContentEditable) getSelection().selectAllChildren(element);
    else element.select();
    return { insert: true };
  }

  function focus(id, element = resolve(id)) {
    element?.focus();
    return !!element && element.getRootNode().activeElement === element;
  }

  function state(id) {
    const element = resolve(id);
    if (!element) return "";
    const target = element.matches(editable) ? element : element.querySelector(editable) ?? element;
    return stateOf(target, roleOf(target, getComputedStyle(target)));
  }

  function press(id) {
    resolve(id).click();
  }

  const scrolls = (element) => element.scrollHeight > element.clientHeight + 1 && /auto|scroll|overlay/.test(getComputedStyle(element).overflowY);

  function scroll(id, value) {
    let element = id ? resolve(id) : document.scrollingElement;
    if (id && value === null) {
      element.scrollIntoView({ block: "center", behavior: "instant" });
      return "";
    }
    if (id) { while (element && !scrolls(element)) element = element.parentElement; }
    else if (element.scrollHeight <= innerHeight + 1) {
      const area = (item) => item.clientWidth * item.clientHeight;
      element = [...document.querySelectorAll("*")].filter(scrolls).sort((a, b) => area(b) - area(a))[0];
    }
    element ??= document.scrollingElement;
    const top = value === "top" ? 0 : value === "bottom" ? element.scrollHeight : element.scrollTop + (Number(value) || innerHeight * 0.8);
    element.scrollTo({ top, behavior: "instant" });
    return ` to ${Math.round(element.scrollTop)} of ${element.scrollHeight - element.clientHeight}`;
  }

  const activity = () => ({ quiet: performance.now() - changed, loading: isLoading() });

  const exists = (id) => !!resolve(id);
  globalThis.tabunuki = { activity, box, exists, find, focus, fromFrame, hitAt, look, ownKey, point, prepareFill, press, resolve, scroll, setValue, state };
})();
