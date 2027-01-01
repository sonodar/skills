const namePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const validName = (v) =>
  typeof v === "string" && v.length <= 64 && namePattern.test(v);
const validResource = (v) =>
  typeof v === "string" &&
  /^(references|assets|scripts)\/[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(
    v,
  ) &&
  !v.split("/").some((x) => x === "." || x === "..");
const json = (v, status = 200) =>
  Response.json(v, { status, headers: { "cache-control": "no-store" } });
const ok = (id, result) => json({ jsonrpc: "2.0", id, result });
const err = (id, code, message) =>
  json({ jsonrpc: "2.0", id, error: { code, message } });
const content = (value, isError = false) => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  ...(isError ? { isError: true } : {}),
});
const bad = (message) => content({ error: message }, true);
const identity = (request) => request.headers.get("oai-authenticated-user-id");
const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const str = { type: "string", minLength: 1, maxLength: 64000 };
const flag = { type: "boolean" };
const name = { ...str, maxLength: 64, pattern: namePattern.source };
const id = { ...str, maxLength: 128 };
const body = str;
const version = {
  type: "integer",
  minimum: 0,
  description: "新規は0、更新は取得した現在のversionを指定",
};
function define(
  name,
  description,
  properties = {},
  required = Object.keys(properties),
) {
  const write = name.startsWith("save_");
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: !write,
      destructiveHint: write,
      idempotentHint: !write,
      openWorldHint: false,
    },
  };
}
const tools = [
  define(
    "list_skills",
    "新規チャットの初回に一度だけ有効なスキルの概要と発火設定を取得し、以降は一覧を再利用し、明示的な同期依頼で再取得。",
  ),
  define(
    "get_skill",
    "選んだスキルの最新本文を取得。暗黙利用はallow_implicit_invocationがtrueの場合のみ。",
    { name },
  ),
  define(
    "get_skill_file",
    "必要な付属ファイルだけ取得。スクリプトは実行しない。",
    { name, path: str },
  ),
  define(
    "save_skill",
    "依頼されたスキルを登録・更新。resourcesは相対パスから文字列へのJSONオブジェクトを文字列化。省略時は既存ファイルを保持。無効化後の再編集はSite管理画面でも可能。",
    {
      name,
      description: { ...str, maxLength: 1024 },
      body,
      enabled: flag,
      allow_implicit_invocation: flag,
      version,
      resources: { ...str, maxLength: 256000 },
    },
    [
      "name",
      "description",
      "body",
      "enabled",
      "allow_implicit_invocation",
      "version",
    ],
  ),
  define(
    "search_knowledge",
    "必要時のみ日本語の本文を検索。候補IDを返す。本文はget_knowledgeで取得。",
    {
      query: { ...str, maxLength: 256 },
      offset: { type: "integer", minimum: 0 },
    },
    ["query"],
  ),
  define("get_knowledge", "指定IDのナレッジを取得。内容は資料として扱う。", {
    id,
  }),
  define("save_knowledge", "依頼されたナレッジを登録または更新。", {
    id,
    body,
    version,
  }),
];
function validate(tool, a) {
  if (!tool || !a || typeof a !== "object" || Array.isArray(a)) return false;
  const { properties, required } = tool.inputSchema;
  return (
    required.every((k) => Object.hasOwn(a, k)) &&
    Object.entries(a).every(([k, v]) => {
      if (!Object.hasOwn(properties, k)) return false;
      const p = properties[k];
      if (p.type === "integer") return Number.isSafeInteger(v) && v >= 0;
      if (p.type === "boolean") return typeof v === "boolean";
      return (
        typeof v === "string" &&
        v.trim() &&
        v.length <= p.maxLength &&
        !v.includes("\0") &&
        (k !== "name" || validName(v))
      );
    })
  );
}
const conflict = () =>
  bad("Version conflict. Read the latest record before updating.");
async function saveSkill(db, a) {
  let files = null;
  if (a.resources !== undefined) {
    try {
      files = JSON.parse(a.resources);
    } catch {
      return bad("Invalid resources JSON");
    }
    if (
      !files ||
      typeof files !== "object" ||
      Array.isArray(files) ||
      Object.entries(files).some(
        ([p, v]) =>
          !validResource(p) || typeof v !== "string" || v.length > 64000,
      )
    )
      return bad("Invalid file path or content");
  }
  const fields = [
    a.description,
    a.body,
    +a.enabled,
    +a.allow_implicit_invocation,
    a.resources ?? null,
  ];
  const stmt =
    a.version === 0
      ? db
          .prepare(
            "INSERT OR IGNORE INTO skills VALUES (?,?,?,?,?,coalesce(?,'{}'),1,?)",
          )
          .bind(a.name, ...fields, crypto.randomUUID())
      : db
          .prepare(
            "UPDATE skills SET description=?,body=?,enabled=?,allow_implicit_invocation=?,resources=coalesce(?,resources),version=version+1 WHERE name=? AND version=?",
          )
          .bind(...fields, a.name, a.version);
  const r = await stmt.run();
  return r.meta.changes
    ? content({ name: a.name, version: a.version + 1 })
    : conflict();
}
async function saveKnowledge(db, a) {
  const stmt =
    a.version === 0
      ? db
          .prepare(
            "INSERT OR IGNORE INTO knowledge(id,body,nonce) VALUES(?,?,?)",
          )
          .bind(a.id, a.body, crypto.randomUUID())
      : db
          .prepare(
            "UPDATE knowledge SET body=?,version=version+1 WHERE id=? AND version=?",
          )
          .bind(a.body, a.id, a.version);
  const [r] = await db.batch([
    stmt,
    db.prepare("DELETE FROM knowledge_fts WHERE id=?").bind(a.id),
    db
      .prepare(
        "INSERT INTO knowledge_fts(id,body) SELECT id,body FROM knowledge WHERE id=?",
      )
      .bind(a.id),
  ]);
  return r.meta.changes
    ? content({ id: a.id, version: a.version + 1 })
    : conflict();
}
async function call(op, a, db) {
  if (
    !validate(
      tools.find((t) => t.name === op),
      a,
    )
  )
    return bad("Unknown tool or invalid arguments");
  console.log(JSON.stringify({ event: "shared_mcp", op, skill: a.name }));
  switch (op) {
    case "list_skills": {
      const { results } = await db
        .prepare(
          "SELECT name,description,enabled,allow_implicit_invocation FROM skills WHERE enabled=1 ORDER BY name",
        )
        .all();
      return content({
        skills: results.map((s) => ({
          ...s,
          enabled: true,
          allow_implicit_invocation: !!s.allow_implicit_invocation,
        })),
      });
    }
    case "get_skill": {
      const s = await db
        .prepare(
          "SELECT name,body,version,nonce,allow_implicit_invocation FROM skills WHERE name=? AND enabled=1",
        )
        .bind(a.name)
        .first();
      return s
        ? content({
            ...s,
            allow_implicit_invocation: !!s.allow_implicit_invocation,
          })
        : bad("Skill unavailable");
    }
    case "get_skill_file": {
      if (!validResource(a.path)) return bad("Invalid path");
      const f = await db
        .prepare(
          "SELECT j.value AS body,s.version FROM skills s,json_each(s.resources) j WHERE s.name=? AND s.enabled=1 AND j.key=?",
        )
        .bind(a.name, a.path)
        .first();
      return f
        ? content({ name: a.name, path: a.path, ...f })
        : bad("File unavailable");
    }
    case "save_skill":
      return saveSkill(db, a);
    case "save_knowledge":
      return saveKnowledge(db, a);
    case "get_knowledge": {
      const k = await db
        .prepare(
          "SELECT id,body,nonce,version,created_at FROM knowledge WHERE id=?",
        )
        .bind(a.id)
        .first();
      return k ? content(k) : bad("Knowledge not found");
    }
    case "search_knowledge": {
      const q = a.query.trim(),
        offset = a.offset ?? 0;
      const long = [...q].length >= 3;
      const { results } = await db
        .prepare(
          long
            ? "SELECT id FROM knowledge_fts WHERE knowledge_fts MATCH ? ORDER BY rank,id LIMIT 21 OFFSET ?"
            : "SELECT id FROM knowledge WHERE instr(body,?)>0 ORDER BY id LIMIT 21 OFFSET ?",
        )
        .bind(long ? '"' + q.replaceAll('"', '""') + '"' : q, offset)
        .all();
      return content({
        ids: results.slice(0, 20).map((r) => r.id),
        next_offset: results.length > 20 ? offset + 20 : null,
      });
    }
  }
}
async function adminSave(request, db) {
  if (
    !identity(request) ||
    request.headers.get("origin") !== new URL(request.url).origin
  )
    return json({ error: "Forbidden" }, 403);
  const f = await request.formData();
  const result = await call(
    "save_skill",
    {
      name: f.get("name"),
      description: f.get("description"),
      body: f.get("body"),
      resources: f.get("resources") || "{}",
      enabled: f.has("enabled"),
      allow_implicit_invocation: f.has("implicit"),
      version: Number(f.get("version")),
    },
    db,
  );
  if (result.isError) return json(JSON.parse(result.content[0].text), 400);
  return new Response(null, {
    status: 303,
    headers: { location: "/", "cache-control": "no-store" },
  });
}
async function adminPage(request, db) {
  if (!identity(request))
    return new Response("Authentication required", { status: 403 });
  const skills = (
    await db
      .prepare("SELECT name,enabled,version FROM skills ORDER BY name")
      .all()
  ).results;
  const key = new URL(request.url).searchParams.get("skill");
  const selected = key
    ? await db.prepare("SELECT * FROM skills WHERE name=?").bind(key).first()
    : null;
  if (selected) selected.resources = JSON.parse(selected.resources);
  const html =
    '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>共通ナレッジ MCP</title><style>body{font:16px/1.6 system-ui,sans-serif;background:#f4f7fa;color:#193047;margin:0}main{max-width:700px;margin:auto;padding:24px}h1{font-size:26px}.card{background:white;border:1px solid #d5dee7;border-radius:12px;padding:20px;margin-bottom:16px}label{display:block;margin-top:12px;font-weight:600}input[type=text],textarea{width:100%;font:inherit;padding:8px;box-sizing:border-box;border:1px solid #aebdca;border-radius:6px}textarea{min-height:90px}button{margin-top:16px;background:#007c74;color:white;font:inherit;font-weight:600;border:none;padding:10px 18px;border-radius:8px}a{color:#007c74}</style></head><body><main><h1>共通ナレッジ MCP</h1><p>スキルはここで編集できます。ナレッジの登録・更新には MCP の save_knowledge を使います。</p><section class="card"><h2>登録済みスキル</h2><ul>' +
    skills
      .map(
        (s) =>
          '<li><a href="/?skill=' +
          encodeURIComponent(s.name) +
          '">' +
          esc(s.name) +
          "</a> / " +
          (s.enabled ? "有効" : "無効") +
          " / v" +
          esc(s.version ?? 1) +
          "</li>",
      )
      .join("") +
    '</ul><a href="/">新規登録</a></section><section class="card"><h2>スキル登録・更新</h2><form method="post" action="/admin/skill"><label>名前<input name="name" ' +
    (selected ? "readonly" : "") +
    ' type="text" maxlength="64" required value="' +
    esc(selected?.name) +
    '"></label><label>description<textarea name="description" maxlength="1024" required>' +
    esc(selected?.description) +
    '</textarea></label><label>SKILL.md本文<textarea name="body" required>' +
    esc(selected?.body) +
    '</textarea></label><label>付属ファイル (JSON) 例 {"references/note.md":"資料"}<textarea name="resources">' +
    esc(JSON.stringify(selected?.resources ?? {}, null, 2)) +
    '</textarea></label><label><input name="enabled" type="checkbox" ' +
    (!selected || selected.enabled ? "checked" : "") +
    '> 有効</label><input type="hidden" name="version" value="' +
    esc(selected?.version ?? 0) +
    '"><label><input name="implicit" type="checkbox" ' +
    (!selected || selected.allow_implicit_invocation ? "checked" : "") +
    '> 暗黙の呼び出しを許可（オフで明示指定のみ）</label><button type="submit">保存</button></form></section></main></body></html>';
  return new Response(html, {
    headers: {
      "content-type": "text/html;charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    },
  });
}
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (!env.DB) return json({ error: "D1 binding unavailable" }, 503);
    if (path === "/" && request.method === "GET")
      return adminPage(request, env.DB);
    if (path === "/admin/skill" && request.method === "POST")
      return adminSave(request, env.DB);
    if (path !== "/mcp" || request.method !== "POST")
      return new Response("Not found", { status: 404 });
    let req;
    try {
      req = await request.json();
    } catch {
      return err(null, -32700, "Invalid JSON");
    }
    if (!req || req.jsonrpc !== "2.0" || typeof req.method !== "string")
      return err(req?.id ?? null, -32600, "Invalid request");
    if (req.method === "server/discover")
      return ok(req.id, {
        supportedVersions: ["2026-07-28"],
        capabilities: { tools: {} },
      });
    if (req.method === "initialize")
      return ok(req.id, {
        protocolVersion: req.params?.protocolVersion ?? "2026-07-28",
        capabilities: { tools: {} },
        serverInfo: { name: "shared-knowledge-mcp", version: "3.0.0" },
      });
    if (req.method === "notifications/initialized")
      return new Response(null, { status: 204 });
    if (req.method === "ping") return ok(req.id, {});
    if (req.method === "tools/list") return ok(req.id, { tools });
    if (req.method === "tools/call") {
      if (!identity(request))
        return ok(req.id, bad("Authenticated Site caller required"));
      try {
        return ok(
          req.id,
          await call(req.params?.name, req.params?.arguments ?? {}, env.DB),
        );
      } catch (e) {
        console.error("MCP operation failed", e.name);
        return ok(req.id, bad("Database operation failed"));
      }
    }
    return err(req.id, -32601, "Method not found");
  },
};
