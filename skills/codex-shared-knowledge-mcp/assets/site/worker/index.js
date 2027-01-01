// The build supplies one fixed messages object for this installation.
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
  description: messages.version,
};
function define(
  name,
  description,
  properties = {},
  required = Object.keys(properties),
) {
  const write = name.startsWith("save_") || name.startsWith("delete_");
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
const updateNonce = {
  ...str,
  maxLength: 128,
  description: messages.updateNonce,
};
const deletion = {
  version: { type: "integer", minimum: 1, description: messages.deleteVersion },
  nonce: { ...str, maxLength: 128, description: messages.deleteNonce },
  confirmed: { type: "boolean", enum: [true], description: messages.confirmed },
};
const tools = [
  define("list_skills", messages.list_skills),
  define("get_skill", messages.get_skill, { name }),
  define("get_skill_file", messages.get_skill_file, { name, path: str }),
  define(
    "save_skill",
    messages.save_skill,
    {
      name,
      description: { ...str, maxLength: 1024 },
      body,
      enabled: flag,
      allow_implicit_invocation: flag,
      version,
      nonce: updateNonce,
      resources: { ...str, maxLength: 256000 },
    },
    ["name", "version"],
  ),
  define(
    "search_knowledge",
    messages.search_knowledge,
    {
      query: { ...str, maxLength: 256 },
      offset: { type: "integer", minimum: 0 },
    },
    ["query"],
  ),
  define("get_knowledge", messages.get_knowledge, {
    id,
  }),
  define(
    "save_knowledge",
    messages.save_knowledge,
    {
      id,
      body,
      version,
      nonce: updateNonce,
    },
    ["id", "body", "version"],
  ),
  define("delete_skill", messages.delete_skill, { name, ...deletion }),
  define("delete_knowledge", messages.delete_knowledge, { id, ...deletion }),
];
function validate(tool, a) {
  if (!tool || !a || typeof a !== "object" || Array.isArray(a)) return false;
  if (tool.name === "save_skill" || tool.name === "save_knowledge") {
    const creating = a.version === 0;
    if (creating === Object.hasOwn(a, "nonce")) return false;
    if (tool.name === "save_skill") {
      const fields = [
        "description",
        "body",
        "enabled",
        "allow_implicit_invocation",
      ];
      if (creating && !fields.every((k) => Object.hasOwn(a, k))) return false;
      if (
        !creating &&
        ![...fields, "resources"].some((k) => Object.hasOwn(a, k))
      )
        return false;
    }
  }
  const { properties, required } = tool.inputSchema;
  return (
    required.every((k) => Object.hasOwn(a, k)) &&
    Object.entries(a).every(([k, v]) => {
      if (!Object.hasOwn(properties, k)) return false;
      const p = properties[k];
      if (p.type === "integer")
        return Number.isSafeInteger(v) && v >= p.minimum;
      if (p.type === "boolean")
        return typeof v === "boolean" && (!p.enum || p.enum.includes(v));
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
const conflict = () => bad(messages.conflict);
async function saveSkill(db, a) {
  let files = null;
  if (a.resources !== undefined) {
    try {
      files = JSON.parse(a.resources);
    } catch {
      return bad(messages.resourcesError);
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
      return bad(messages.fileError);
  }
  const fields = [
    a.description ?? null,
    a.body ?? null,
    a.enabled === undefined ? null : Number(a.enabled),
    a.allow_implicit_invocation === undefined
      ? null
      : Number(a.allow_implicit_invocation),
    files === null ? null : JSON.stringify(files),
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
            `UPDATE skills SET
              description=coalesce(?,description), body=coalesce(?,body),
              enabled=coalesce(?,enabled),
              allow_implicit_invocation=coalesce(?,allow_implicit_invocation),
              resources=coalesce(?,resources), version=version+1
            WHERE name=? AND version=? AND nonce=?`,
          )
          .bind(...fields, a.name, a.version, a.nonce);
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
            "UPDATE knowledge SET body=?,version=version+1 WHERE id=? AND version=? AND nonce=?",
          )
          .bind(a.body, a.id, a.version, a.nonce);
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
    return bad(messages.argumentsError);
  console.log(JSON.stringify({ event: "shared_mcp", op, skill: a.name }));
  switch (op) {
    case "delete_skill": {
      // Files are stored in the same row. A recreated name has a new nonce.
      const r = await db
        .prepare("DELETE FROM skills WHERE name=? AND version=? AND nonce=?")
        .bind(a.name, a.version, a.nonce)
        .run();
      return r.meta.changes
        ? content({ deleted: true, name: a.name })
        : bad(messages.deleteConflict);
    }
    case "delete_knowledge": {
      // Both operations share a D1 transaction and the same identity check.
      const [, r] = await db.batch([
        db
          .prepare(
            "DELETE FROM knowledge_fts WHERE id=? AND EXISTS (SELECT 1 FROM knowledge WHERE id=? AND version=? AND nonce=?)",
          )
          .bind(a.id, a.id, a.version, a.nonce),
        db
          .prepare("DELETE FROM knowledge WHERE id=? AND version=? AND nonce=?")
          .bind(a.id, a.version, a.nonce),
      ]);
      return r.meta.changes
        ? content({ deleted: true, id: a.id })
        : bad(messages.deleteConflict);
    }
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
          "SELECT name,description,body,version,nonce,allow_implicit_invocation FROM skills WHERE name=? AND enabled=1",
        )
        .bind(a.name)
        .first();
      return s
        ? content({
            ...s,
            allow_implicit_invocation: !!s.allow_implicit_invocation,
          })
        : bad(messages.skillError);
    }
    case "get_skill_file": {
      if (!validResource(a.path)) return bad(messages.pathError);
      const f = await db
        .prepare(
          "SELECT j.value AS body,s.version FROM skills s,json_each(s.resources) j WHERE s.name=? AND s.enabled=1 AND j.key=?",
        )
        .bind(a.name, a.path)
        .first();
      return f
        ? content({ name: a.name, path: a.path, ...f })
        : bad(messages.missingFile);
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
      return k ? content(k) : bad(messages.missingKnowledge);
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
function deletionForm(kind, record) {
  const skill = kind === "skill";
  const key = skill ? "name" : "id";
  return `<section class="card"><h2>${esc(messages.deleteTitle)} · ${esc(record[key])} (v${record.version})</h2>
    <p>${esc(skill ? messages.skillImpact : messages.recordImpact)}</p>
    <form action="/admin/delete/${kind}" method="post">
      <input type="hidden" name="${key}" value="${esc(record[key])}">
      <input type="hidden" name="version" value="${record.version}">
      <input type="hidden" name="nonce" value="${esc(record.nonce)}">
      <label><input required type="checkbox" name="confirmed" value="yes"> ${esc(messages.confirmLabel)}</label>
      <button class="danger" type="submit">${esc(messages.remove)}</button>
    </form></section>`;
}
async function adminSave(request, db, path) {
  if (
    !identity(request) ||
    request.headers.get("origin") !== new URL(request.url).origin
  )
    return json({ error: messages.forbidden }, 403);
  const f = await request.formData();
  // The editor pretty-prints JSON. Apply the MCP size limit to compact JSON.
  if (path === "/admin/skill" && f.has("resources")) {
    try {
      f.set(
        "resources",
        JSON.stringify(JSON.parse(f.get("resources") || "{}")),
      );
    } catch {
      return json({ error: messages.resourcesError }, 400);
    }
  }
  const key = path === "/admin/delete/skill" ? "name" : "id";
  const result = path.startsWith("/admin/delete/")
    ? await call(
        key === "name" ? "delete_skill" : "delete_knowledge",
        {
          [key]: f.get(key),
          version: Number(f.get("version")),
          nonce: f.get("nonce"),
          confirmed: f.get("confirmed") === "yes",
        },
        db,
      )
    : await call(
        "save_skill",
        {
          name: f.get("name"),
          description: f.get("description"),
          body: f.get("body"),
          ...(f.has("resources") ? { resources: f.get("resources") } : {}),
          ...(f.has("nonce") ? { nonce: f.get("nonce") } : {}),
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
  if (!identity(request)) return new Response(messages.auth, { status: 403 });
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
  const id = new URL(request.url).searchParams.get("knowledge");
  const knowledge = id
    ? await db
        .prepare("SELECT id,body,version,nonce FROM knowledge WHERE id=?")
        .bind(id)
        .first()
    : null;
  const lookup = `<section class="card"><h2>${esc(messages.lookup)}</h2>
    <form method="get" action="/"><label>${esc(messages.recordId)}
    <input type="text" name="knowledge" maxlength="128" required value="${esc(id)}"></label>
    <button type="submit">${esc(messages.review)}</button></form>
    ${knowledge ? "<pre>" + esc(knowledge.body) + "</pre>" : id ? "<p>" + esc(messages.missingKnowledge) + "</p>" : ""}</section>`;
  const html =
    '<!doctype html><html lang="' +
    messages.lang +
    '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    esc(messages.title) +
    "</title><style>body{font:16px/1.6 system-ui,sans-serif;background:#f4f7fa;color:#193047;margin:0}main{max-width:700px;margin:auto;padding:24px}h1{font-size:26px}.card{background:white;border:1px solid #d5dee7;border-radius:12px;padding:20px;margin-bottom:16px}label{display:block;margin-top:12px;font-weight:600}input[type=text],textarea{width:100%;font:inherit;padding:8px;box-sizing:border-box;border:1px solid #aebdca;border-radius:6px}textarea{min-height:90px}button{margin-top:16px;background:#007c74;color:white;font:inherit;font-weight:600;border:none;padding:10px 18px;border-radius:8px}a{color:#007c74}.danger{background:#a12530}pre{white-space:pre-wrap;font:inherit}main{overflow-wrap:anywhere}</style></head><body><main><h1>" +
    esc(messages.title) +
    "</h1><p>" +
    esc(messages.help) +
    '</p><section class="card"><h2>' +
    esc(messages.catalog) +
    "</h2><ul>" +
    skills
      .map(
        (s) =>
          '<li><a href="/?skill=' +
          encodeURIComponent(s.name) +
          '">' +
          esc(s.name) +
          "</a> / " +
          esc(s.enabled ? messages.enabled : messages.disabled) +
          " / v" +
          esc(s.version ?? 1) +
          "</li>",
      )
      .join("") +
    '</ul><a href="/">' +
    esc(messages.newSkill) +
    '</a></section><section class="card"><h2>' +
    esc(messages.form) +
    '</h2><form method="post" action="/admin/skill"><label>' +
    esc(messages.name) +
    '<input name="name" ' +
    (selected ? "readonly" : "") +
    ' type="text" maxlength="64" required value="' +
    esc(selected?.name) +
    '"></label><label>' +
    esc(messages.description) +
    '<textarea name="description" maxlength="1024" required>' +
    esc(selected?.description) +
    "</textarea></label><label>" +
    esc(messages.body) +
    '<textarea name="body" required>' +
    esc(selected?.body) +
    "</textarea></label><label>" +
    esc(messages.files) +
    '<textarea name="resources">' +
    esc(JSON.stringify(selected?.resources ?? {}, null, 2)) +
    '</textarea></label><label><input name="enabled" type="checkbox" ' +
    (!selected || selected.enabled ? "checked" : "") +
    "> " +
    esc(messages.enabled) +
    '</label><input type="hidden" name="version" value="' +
    esc(selected?.version ?? 0) +
    '">' +
    (selected
      ? '<input type="hidden" name="nonce" value="' + esc(selected.nonce) + '">'
      : "") +
    '<label><input name="implicit" type="checkbox" ' +
    (!selected || selected.allow_implicit_invocation ? "checked" : "") +
    "> " +
    esc(messages.implicit) +
    '</label><button type="submit">' +
    esc(messages.save) +
    "</button></form></section>" +
    (selected ? deletionForm("skill", selected) : "") +
    lookup +
    (knowledge ? deletionForm("knowledge", knowledge) : "") +
    "</main></body></html>";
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
    if (!env.DB) return json({ error: messages.db }, 503);
    if (path === "/" && request.method === "GET")
      return adminPage(request, env.DB);
    if (
      [
        "/admin/skill",
        "/admin/delete/skill",
        "/admin/delete/knowledge",
      ].includes(path) &&
      request.method === "POST"
    )
      return adminSave(request, env.DB, path);
    if (path !== "/mcp" || request.method !== "POST")
      return new Response(messages.missing, { status: 404 });
    let req;
    try {
      req = await request.json();
    } catch {
      return err(null, -32700, messages.jsonError);
    }
    if (!req || req.jsonrpc !== "2.0" || typeof req.method !== "string")
      return err(req?.id ?? null, -32600, messages.requestError);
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
      if (!identity(request)) return ok(req.id, bad(messages.siteAuth));
      try {
        return ok(
          req.id,
          await call(req.params?.name, req.params?.arguments ?? {}, env.DB),
        );
      } catch (e) {
        console.error("MCP operation failed", e.name);
        return ok(req.id, bad(messages.dbError));
      }
    }
    return err(req.id, -32601, messages.methodError);
  },
};
