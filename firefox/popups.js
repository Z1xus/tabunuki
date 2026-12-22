export async function keepPopupsBehind(session, work) {
  session.opening = [];
  const result = await work();
  const opened = await Promise.all(session.opening);
  return { result, opened: opened.filter(Boolean) };
}
