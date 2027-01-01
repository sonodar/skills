import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../worker/index.js";
const sql = new DatabaseSync(":memory:");
const read = (p) => readFileSync(p, "utf8");
sql.exec(read("drizzle/0000_shared.sql"));
const DB = {
  prepare(q) {
    const st = sql.prepare(q);
    let a = [];
    return {
      bind(...args) {
        a = args;
        return this;
      },
      first: () => st.get(...a),
      all: () => ({ results: st.all(...a) }),
      run: () => ({ meta: st.run(...a) }),
    };
  },
  batch(arr) {
    sql.exec("BEGIN");
    const res = arr.map((s) => s.run());
    sql.exec("COMMIT");
    return res;
  },
};
async function rpc(method, params, auth = true) {
  const response = await worker.fetch(
    new Request("https://test/mcp", {
      method: "POST",
      headers: auth ? { "oai-authenticated-user-id": "test" } : {},
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    { DB },
  );
  return (await response.json()).result;
}
const history = [];
async function call(name, args = {}, error = false) {
  history.push(name);
  const r = await rpc("tools/call", { name, arguments: args });
  assert.equal(!!r.isError, error, r.content[0].text);
  return JSON.parse(r.content[0].text);
}
assert.deepEqual(
  (await rpc("tools/list")).tools.map((t) => t.name),
  [
    "list_skills",
    "get_skill",
    "get_skill_file",
    "save_skill",
    "search_knowledge",
    "get_knowledge",
    "save_knowledge",
  ],
);
assert((await rpc("tools/call", { name: "list_skills" }, false)).isError);
await call("read_probe", {}, true);
await call("skill_paper_crane_report", {}, true);
assert.deepEqual(await call("list_skills"), { skills: [] });
for (const { tool, args } of JSON.parse(read("examples.json")))
  await call(tool, args);
history.length = 0;
const catalog = await call("list_skills");
assert.equal(catalog.skills.length, 2);
for (const s of catalog.skills)
  assert.deepEqual(Object.keys(s), [
    "name",
    "description",
    "enabled",
    "allow_implicit_invocation",
  ]);
console.log(
  JSON.stringify(catalog),
  Buffer.byteLength(JSON.stringify(catalog)),
  "bytes",
);
const use = async (key) =>
  call("get_skill", {
    name: catalog.skills.find(
      (s) => s.description.includes(key) && s.allow_implicit_invocation,
    ).name,
  });
const crane = await use("折り鶴");
assert(!crane.body.includes("get_knowledge"));
assert(crane.body.includes("銀色"));
const owl = await use("フクロウ");
assert(owl.body.includes("get_knowledge"));
const k = await call("get_knowledge", { id: "demo-owl" });
assert(k.body.includes("緑のフクロウ"));
console.log(crane.body, owl.body, k.body, history);
assert.deepEqual(history, [
  "list_skills",
  "get_skill",
  "get_skill",
  "get_knowledge",
]);
assert(owl.body.includes(k.id));
const search = async (query) => (await call("search_knowledge", { query })).ids;
assert.deepEqual(await search("フクロウ"), [k.id]);
assert.deepEqual(await search("折り鶴"), []);
assert.deepEqual(await search("緑"), [k.id]);
const id = "test";
await call("save_knowledge", { id, body: "山のふもと", version: 0 });
await call("save_knowledge", { id, body: "青い海", version: 1 });
await call("save_knowledge", { id, body: "古い記録", version: 1 }, true);
assert.deepEqual(await search("山のふもと"), []);
assert.deepEqual(await search("青い海"), [id]);
const s = {
  name: "test",
  body: "one",
  description: "テスト",
  enabled: true,
  allow_implicit_invocation: false,
  version: 0,
};
const path = "references/note.md";
await call("save_skill", {
  ...s,
  resources: JSON.stringify({ [path]: "support" }),
});
assert.equal(
  (await call("list_skills")).skills.at(-1).allow_implicit_invocation,
  false,
);
await call("save_skill", { ...s, body: "two", version: 1 });
assert.equal((await call("get_skill", { name: "test" })).body, "two");
assert.equal(
  (await call("get_skill_file", { name: "test", path })).body,
  "support",
);
await call("get_skill_file", { name: "test", path: "scripts/../note" }, true);
await call("save_skill", { ...s, enabled: false, version: 2 });
assert.equal((await call("list_skills")).skills.length, 2);
await call("get_skill", { name: "test" }, true);
await call("get_skill_file", { name: "test", path }, true);
assert.equal(catalog.skills.length, 2);
assert.equal(
  (
    await call("get_skill_file", {
      name: "owl-report",
      path: "references/format.md",
    })
  ).body,
  "観察番号｜色｜動作",
);
const page = await worker.fetch(
  new Request("https://test/?skill=owl-report", {
    headers: { "oai-authenticated-user-id": "test" },
  }),
  { DB },
);
assert.equal(page.status, 200);
assert((await page.text()).includes("demo-owl"));
console.log("PASS");
