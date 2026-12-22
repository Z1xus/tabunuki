import { run } from "./frames.js";

const lifetime = 5 * 60 * 1000;
const types = {
  csv: "text/csv",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  gif: "image/gif",
  html: "text/html",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  json: "application/json",
  md: "text/markdown",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  pdf: "application/pdf",
  png: "image/png",
  svg: "image/svg+xml",
  txt: "text/plain",
  webm: "video/webm",
  webp: "image/webp",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  zip: "application/zip",
};
const transfers = new Map();

export function receive({ transfer, path, data }) {
  if (!transfers.has(transfer)) {
    transfers.set(transfer, new Map());
    setTimeout(() => transfers.delete(transfer), lifetime);
  }
  const files = transfers.get(transfer);
  files.set(path, (files.get(path) ?? "") + data);
}

export async function chooseFiles({ tab, frame, transfer }, paths, openPicker) {
  const files = paths.map((path) => {
    const name = path.split(/[\\/]/).at(-1);
    return { name, type: types[name.split(".").at(-1).toLowerCase()] ?? "", data: transfers.get(transfer).get(path) };
  });
  try {
    await run(tab, frame, "catchPicker");
    await openPicker();
    return await run(tab, frame, "giveFiles", files);
  } catch (error) {
    await run(tab, frame, "releasePicker").catch(() => {});
    throw error;
  }
}
