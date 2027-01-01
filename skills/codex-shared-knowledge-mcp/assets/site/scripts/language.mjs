import { readFile } from "node:fs/promises";

export function checkLanguage(value) {
  if (!["ja", "en"].includes(value)) {
    throw new Error("Select 日本語 (ja) or English (en) before building.");
  }
  return value;
}

export async function renderWorker(value) {
  const language = checkLanguage(value);
  const messages = JSON.parse(
    await readFile(`locales/${language}.json`, "utf8"),
  );
  const source = await readFile("worker/index.js", "utf8");
  if (messages.lang !== language) throw new Error("Locale mismatch");
  for (const [, key] of source.matchAll(/\bmessages\.(\w+)/g)) {
    if (!messages[key]?.trim()) throw new Error(`Missing translation: ${key}`);
  }
  return `const messages = ${JSON.stringify(messages)};\n${source}`;
}
