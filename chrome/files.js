import { next, send } from "./session.js";

export async function chooseFiles({ tab }, files, openPicker) {
  await send(tab, "Page.setInterceptFileChooserDialog", { enabled: true });
  try {
    const opened = next(tab, "Page.fileChooserOpened", 3000);
    await send(tab, "Runtime.evaluate", { expression: "0", userGesture: true });
    await openPicker();
    const chooser = await opened;
    if (chooser) await send(tab, "DOM.setFileInputFiles", { files, backendNodeId: chooser.backendNodeId });
    return Boolean(chooser);
  } finally {
    await send(tab, "Page.setInterceptFileChooserDialog", { enabled: false });
  }
}
