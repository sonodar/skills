import { readFile, mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";

import { renderWorker } from "./language.mjs";

const manifest = JSON.parse(await readFile(".openai/hosting.json", "utf8"));
assert(
  manifest.project_id &&
    manifest.d1 === "DB" &&
    manifest.capabilities?.includes("mcp") &&
    !manifest.static,
  "Configure the target Site ID, DB binding and mcp capability in .openai/hosting.json",
);
await mkdir("dist/server", { recursive: true });
const language = (await readFile("language.txt", "utf8")).trim();
await writeFile("dist/server/index.js", await renderWorker(language));
assert.equal(
  typeof (await import("../dist/server/index.js")).default.fetch,
  "function",
);
