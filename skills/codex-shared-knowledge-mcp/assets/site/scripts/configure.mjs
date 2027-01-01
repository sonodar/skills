import { writeFile, readFile } from "node:fs/promises";
import { checkLanguage } from "./language.mjs";

const language = checkLanguage(process.argv[2]);
try {
  await writeFile("language.txt", language + "\n", { flag: "wx" });
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  const saved = (await readFile("language.txt", "utf8")).trim();
  if (saved !== language)
    throw new Error("Installation language already set. Check language.txt.");
}
console.log(language);
