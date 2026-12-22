import { next, send, startCast } from "./session.js";

const measure = `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done({
  width: innerWidth, height: innerHeight, full: document.documentElement.scrollHeight
}))))`;

async function paint(tab) {
  const { result } = await send(tab, "Runtime.evaluate", { expression: measure, awaitPromise: true, returnByValue: true });
  return result.value;
}

async function frame(session, options) {
  const { tab } = session;
  await send(tab, "Page.stopScreencast");
  const started = startCast(session, options);
  const cast = session.casts;
  const received = next(tab, "Page.screencastFrame", 5000, ({ sessionId }) => sessionId >= cast);
  await started;
  const image = await received;
  await send(tab, "Page.stopScreencast");
  if (!image) throw new Error("The page did not paint. Try again.");
  return image.data;
}

async function crop(data, type, area, view) {
  const image = await createImageBitmap(await (await fetch(`data:image/${type};base64,${data}`)).blob());
  const scale = image.width / view.width;
  const [width, height] = [Math.max(1, Math.round(area.width * scale)), Math.max(1, Math.round(area.height * scale))];
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d").drawImage(image, -area.x * scale, -area.y * scale);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: `image/${type}`, quality: 0.8 })).arrayBuffer());
  return bytes.toBase64();
}

export async function picture(session, { type, area, tallest, widest }) {
  const { tab } = session;
  const options = { format: type, quality: 80, maxWidth: widest, maxHeight: widest };
  const view = await paint(tab);
  if (tallest) await send(tab, "Emulation.setDeviceMetricsOverride", { width: view.width, height: Math.min(view.full, tallest), deviceScaleFactor: 0, mobile: false });
  try {
    if (tallest) await paint(tab);
    const data = await frame(session, options);
    return area ? await crop(data, type, area, view) : data;
  } finally {
    if (tallest) await send(tab, "Emulation.clearDeviceMetricsOverride");
  }
}
