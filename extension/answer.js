const answerLimit = 10000;

export class Unresponsive extends Error {
  message = "The page doesn't respond. Close the tab and open the page again.";
}

export async function answered(work, limit = answerLimit, error) {
  let timer;
  const late = new Promise((_, reject) => (timer = setTimeout(() => reject(error ?? new Unresponsive()), limit)));
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}
