import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderWorker } from "./language.mjs";
const language = process.argv[2];
const ja = language === "ja";
const source = await renderWorker(language);
const worker = (
  await import(
    "data:text/javascript;base64," + Buffer.from(source).toString("base64")
  )
).default;
const craneKey = ja ? "折り鶴" : "paper crane";
const owlKey = ja ? "フクロウ" : "owl";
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
    "delete_skill",
    "delete_knowledge",
  ],
);
assert((await rpc("tools/call", { name: "list_skills" }, false)).isError);
await call("read_probe", {}, true);
await call("skill_paper_crane_report", {}, true);
assert.deepEqual(await call("list_skills"), { skills: [] });
for (const { tool, args } of JSON.parse(
  read(ja ? "examples.json" : "examples.en.json"),
))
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
const crane = await use(craneKey);
assert(!crane.body.includes("get_knowledge"));
assert(crane.body.includes(ja ? "銀色" : "Silver"));
const owl = await use(owlKey);
assert(owl.body.includes("get_knowledge"));
const k = await call("get_knowledge", { id: "demo-owl" });
assert(k.body.includes(ja ? "緑のフクロウ" : "green owl"));
console.log(crane.body, owl.body, k.body, history);
assert.deepEqual(history, [
  "list_skills",
  "get_skill",
  "get_skill",
  "get_knowledge",
]);
assert(owl.body.includes(k.id));
const search = async (query) => (await call("search_knowledge", { query })).ids;
assert.deepEqual(await search(owlKey), [k.id]);
assert.deepEqual(await search(craneKey), []);
assert.deepEqual(await search(ja ? "緑" : "ow"), [k.id]);
const id = "test";
await call("save_knowledge", { id, body: "山のふもと", version: 0 });
const { nonce } = await call("get_knowledge", { id });
await call("save_knowledge", { id, body: "invalid", version: 1 }, true);
await call("save_knowledge", { id, body: "青い海", version: 1, nonce });
await call("save_knowledge", { id, body: "古い記録", version: 1, nonce }, true);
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
// Simulate a second client writing while the first keeps its catalog.
assert(!catalog.skills.some((item) => item.name === s.name));
const refreshed = await call("list_skills");
const entry = refreshed.skills.find((item) => item.name === s.name);
assert.equal(entry.allow_implicit_invocation, false);
const before = await call("get_skill", { name: entry.name });
assert.equal(before.body, "one");
const start = history.length;
await call("save_skill", {
  ...s,
  description: "改訂版",
  body: "two",
  version: before.version,
  nonce: before.nonce,
});
const latest = await call("get_skill", { name: entry.name });
assert.deepEqual(history.slice(start), ["save_skill", "get_skill"]);
assert.equal(latest.body, "two");
assert.equal(latest.version, before.version + 1);
assert.equal(entry.description, s.description);
assert.equal(latest.description, "改訂版");
// A body edit must preserve metadata changed after the catalog was read.
const edit = { name: entry.name, version: latest.version, nonce: latest.nonce };
await call("save_skill", edit, true);
await call(
  "save_skill",
  { name: entry.name, version: latest.version, body: "invalid" },
  true,
);
await call("save_skill", { ...edit, body: "three" });
const updated = await call("get_skill", { name: entry.name });
assert.deepEqual(updated, {
  ...latest,
  body: "three",
  version: latest.version + 1,
});
const synced = await call("list_skills");
assert.equal(
  synced.skills.find((item) => item.name === s.name).description,
  "改訂版",
);
await call(
  "save_skill",
  { ...s, version: before.version, nonce: before.nonce },
  true,
);
assert.equal(
  (await call("get_skill_file", { name: "test", path })).body,
  "support",
);
await call("get_skill_file", { name: "test", path: "scripts/../note" }, true);
await call("save_skill", {
  name: s.name,
  enabled: false,
  version: updated.version,
  nonce: updated.nonce,
});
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
  ja ? "観察番号｜色｜動作" : "Number | Color | Action",
);
const page = await worker.fetch(
  new Request("https://test/?skill=owl-report", {
    headers: { "oai-authenticated-user-id": "test" },
  }),
  { DB },
);
assert.equal(page.status, 200);
const html = await page.text();
assert(html.includes("demo-owl"));
assert(html.includes('lang="' + language + '"'));
assert(html.includes(ja ? "登録済みスキル" : "Registered skills"));
const tools = (await rpc("tools/list")).tools;
for (const tool of tools) {
  assert(tool.description.length > 0);
  assert.equal(/[ぁ-鿿]/u.test(tool.description), ja);
}
if (!ja) assert(!/[ぁ-鿿]/u.test(html + JSON.stringify(tools)));
assert.equal(
  (await call("get_skill", { name: "missing" }, true)).error,
  ja ? "スキルを取得できません。" : "Skill unavailable",
);
for (const op of ["delete_skill", "delete_knowledge"]) {
  const tool = tools.find((t) => t.name === op);
  assert(tool.annotations.destructiveHint && !tool.annotations.readOnlyHint);
  assert(tool.inputSchema.required.includes("confirmed"));
}
function confirmation({ version, nonce }) {
  return { version, nonce, confirmed: true };
}
const target = { name: owl.name, ...confirmation(owl) };
for (const invalid of [
  { confirmed: false },
  { confirmed: undefined },
  { version: 0 },
  { nonce: "other" },
  { version: owl.version + 1 },
])
  await call("delete_skill", { ...target, ...invalid }, true);
assert(
  (await rpc("tools/call", { name: "delete_skill", arguments: target }, false))
    .isError,
);
assert.equal((await call("get_skill", { name: owl.name })).nonce, owl.nonce);
assert((await call("delete_skill", target)).deleted);
await call("get_skill", { name: owl.name }, true);
await call(
  "get_skill_file",
  { name: owl.name, path: "references/format.md" },
  true,
);
assert(
  !(await call("list_skills")).skills.some((item) => item.name === owl.name),
);
assert.equal((await call("get_knowledge", { id: k.id })).nonce, k.nonce);
const record = { id: k.id, ...confirmation(k) };
await call("delete_knowledge", { ...record, confirmed: false }, true);
await call("delete_knowledge", { ...record, version: 2 }, true);
await call("delete_knowledge", { ...record, nonce: "other" }, true);
assert.deepEqual(await search(owlKey), [k.id]);
assert((await call("delete_knowledge", record)).deleted);
assert.deepEqual(await search(owlKey), []);
await call("get_knowledge", { id: k.id }, true);
await call("save_knowledge", { id: k.id, version: 0, body: k.body });
const replacement = await call("get_knowledge", { id: k.id });
assert.equal(replacement.version, k.version);
assert.notEqual(replacement.nonce, k.nonce);
await call(
  "save_knowledge",
  { id: k.id, body: "stale", version: k.version, nonce: k.nonce },
  true,
);
assert.deepEqual(await call("get_knowledge", { id: k.id }), replacement);
await call("delete_knowledge", record, true);
assert.deepEqual(await search(owlKey), [k.id]);
assert.equal(
  (await call("get_skill", { name: crane.name })).nonce,
  crane.nonce,
);
const admin = (route, fields, origin = "https://test") =>
  worker.fetch(
    new Request("https://test" + route, {
      method: fields ? "POST" : "GET",
      headers: { "oai-authenticated-user-id": "test", origin },
      body: fields ? new URLSearchParams(fields) : undefined,
    }),
    { DB },
  );
for (const [kind, route] of [
  ["skill", "/?skill=paper-crane-report"],
  ["knowledge", "/?knowledge=demo-owl"],
]) {
  const action = "/admin/delete/" + kind;
  const markup = await (await admin(route)).text();
  assert(markup.includes('action="' + action + '"'));
  assert(markup.includes(ja ? "完全に削除" : "Delete permanently"));
  const fields = Object.fromEntries(
    [...markup.matchAll(/type="hidden" name="(\w+)" value="([^"]+)"/g)].map(
      (m) => [m[1], m[2]],
    ),
  );
  assert.equal((await admin(action, fields)).status, 400);
  fields.confirmed = "yes";
  assert.equal(
    (await admin(action, fields, "https://external.test")).status,
    403,
  );
  assert.equal(
    (await admin(action, { ...fields, nonce: "stale" })).status,
    400,
  );
  assert.equal((await admin(action, fields)).status, 303);
  assert.equal((await admin(action, fields)).status, 400);
}
assert.deepEqual(await search(owlKey), []);
assert.deepEqual(await search("青い海"), [id]);
await call("get_skill", { name: crane.name }, true);

// Keep a real editor form open across deletion and recreation.
const name = "recreated";
async function editor() {
  const markup = await (await admin("/?skill=" + name)).text();
  const form = markup.split('action="/admin/skill"')[1].split("</form>")[0];
  return {
    name,
    description: s.description,
    enabled: "on",
    body: "edited",
    version: form.match(/name="version" value="([^"]+)"/)[1],
    nonce: form.match(/name="nonce" value="([^"]+)"/)[1],
    resources: form
      .match(/name="resources">([^<]*)<\/textarea>/)[1]
      .replaceAll("&quot;", '"'),
  };
}
await call("save_skill", { name, version: 0, body: "incomplete" }, true);
await call("save_skill", { ...s, name });
const old = await call("get_skill", { name });
const stale = await editor();
assert.equal(stale.nonce, old.nonce);
await call("delete_skill", { name, ...confirmation(old) });
const files = {
  "assets/a.txt": "a".repeat(64000),
  "assets/b.txt": "b".repeat(64000),
  "assets/c.txt": "c".repeat(64000),
  "assets/d.txt": "",
};
files["assets/d.txt"] = "d".repeat(255993 - JSON.stringify(files).length);
await call("save_skill", {
  ...s,
  name,
  body: "new",
  resources: JSON.stringify(files),
});
const fresh = await call("get_skill", { name });
assert.equal(fresh.version, old.version);
assert.notEqual(fresh.nonce, old.nonce);
await call(
  "save_skill",
  { ...s, name, version: old.version, nonce: old.nonce },
  true,
);
assert.equal((await admin("/admin/skill", stale)).status, 400);
assert.deepEqual(await call("get_skill", { name }), fresh);

// Formatting alone must not consume the resource budget.
const form = await editor();
assert.equal(form.resources.length, 256010);
for (const resources of [
  "{",
  JSON.stringify({ ...files, "assets/e.txt": "extra" }),
]) {
  assert.equal(
    (await admin("/admin/skill", { ...form, resources })).status,
    400,
  );
}
assert.equal((await admin("/admin/skill", form)).status, 303);
assert.equal((await call("get_skill", { name })).body, form.body);
for (const [path, value] of Object.entries(files)) {
  assert.equal((await call("get_skill_file", { name, path })).body, value);
}
console.log(language);
console.log("PASS");
