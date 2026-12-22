import { Blocked, run } from "./frames.js";

export async function picture({ tab }, { type, area, tallest, widest = Infinity }) {
  const options = { format: type, quality: 80 };
  try {
    const view = await run(tab, 0, "view");
    if (area) options.rect = { ...area, x: view.left + area.x, y: view.top + area.y };
    else if (tallest) options.rect = { x: 0, y: 0, width: view.width, height: Math.min(view.full, tallest) };
    const { width, height } = options.rect ?? view;
    options.scale = Math.min(view.ratio, widest / Math.max(width, height));
  } catch (error) {
    if (!(error instanceof Blocked) || area || tallest) throw error;
  }
  const image = await chrome.tabs.captureTab(tab, options);
  return image.slice(image.indexOf(",") + 1);
}
