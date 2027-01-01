# Design rationale | How one catalog read supports later skill selection

[Overview](README.md) · [日本語の概要](README.ja.md)

One person may teach Codex a procedure and want to reuse it in ChatGPT or Dot. **Tell the model what it can do once per chat. Show it how to do the selected task when needed.** On the first request, the client retrieves a catalog of enabled skills. If that request already matches a skill, the client can fetch its instructions in the same turn.

## 1. Why read the catalog just once?

### Full-text retrieval worked. Why skip a search on every turn?

In a prototype, the model chose search terms from a natural-language request, found a stored procedure and followed it. Retrieval even worked for some paraphrases.

Asking the model to search only when a relevant skill exists leaves a gap. Before seeing the catalog, how would it know that the owner has a custom reporting procedure for “show me the observations”? Searching every turn removes that decision but adds a round trip and search results even to casual conversation.

### Publishing one tool per skill did not ensure visibility

We next generated an MCP tool for each skill and put selection criteria in its description. Clients could load tool definitions on demand. We could not count on every description being visible at chat start. In one trial an existing chat retained a retired tool name after an update and the call failed.

MCP’s `tools/list` describes **operations**. The fixed tool `list_skills` returns **procedures registered by the owner**. Providing the catalog as a tool result lets the owner add skills without changing the plugin’s tool definitions. A short instruction saved once per client tells the model to make that first call.

The initial request still costs a round trip. Larger catalogs consume more context. Excluding manual refresh, the intended discovery cost is one call per chat regardless of turn count. Body, file and knowledge reads are separate. We have no measurements showing universal reductions in tokens or latency. For short chats or large libraries, measure catalog size and selection accuracy before deciding whether to keep this approach.

## 2. How can the model choose a skill from the list alone?

Following [Agent Skills progressive disclosure](https://agentskills.io/specification#progressive-disclosure), the server separates selection criteria from execution instructions. Here is one example entry.

```json
{
  "name": "paper-crane-report",
  "description": "Use for fictional origami crane observation reports or results. Exclude requests for folding instructions.",
  "enabled": true,
  "allow_implicit_invocation": true
}
```

While the result remains in context, the model can consider the description alongside a later request. “Show me the crane observations” matches both the subject and the intent. “How do I fold a crane?” shares a noun but falls outside the stated scope. **The description supplies the selection criteria. The name supplies the lookup key.** No database query is needed to make that choice.

| Request in the same chat | Information used | Expected calls |
| --- | --- | --- |
| First, “Show the paper crane observations” | The saved instruction initiates discovery and the description matches | `list_skills` → `get_skill("paper-crane-report")` |
| “How do I fold it?” | The exclusion in the catalog | None |
| “Give me the owl report” | Another entry in the same list and the record ID in its body | `get_skill("owl-report")` → `get_knowledge("demo-owl")` |
| “Show the formatting reference too” | The path in the selected procedure | `get_skill_file` |

The server excludes skills with `enabled=false` from the list and denies body and file reads. Skills with `allow_implicit_invocation=false` remain visible. The client must select them only on explicit request because the client interprets the user's intent.

This depends on the model following instructions and retaining the catalog in context. Selection may fail if a long conversation loses the description or startup instructions do not apply. MCP does not monitor utterances here. We aim for usability comparable to ordinary skills without guaranteeing implicit invocation.

### What changes when another chat adds a skill?

**The catalog is a snapshot.** If you register a skill in one chat, another chat that already fetched its list will not see the new skill until you refresh that list. Descriptions and invocation settings can also become stale. For a known name, each `get_skill` call reads the current body. A disabled skill becomes inaccessible even if its name remains in the snapshot.

The catalog guides selection. For edits, read the current record and send only the fields being changed. This keeps a cached description from overwriting a newer one during a body edit. Each update checks both the version and the full nonce because recreating the same name or ID resets the version but generates a new nonce.

The person who adds a skill is the person who will use it. They know what changed and can ask to “sync skills” if they need it immediately. Otherwise the next chat is soon enough. A successful sync replaces the entire list. A failed sync preserves the previous list and reports the failure. This is why we avoided per-turn polling and change notifications. Revisit that decision if multiple authors can make changes unknown to one another.

## Evidence and limits

Prototype logs showed a catalog read followed by a paper crane body read. Another sequence included an unnecessary knowledge search between them. In an early trial the model invented a report and no matching catalog call appeared during the observation window. A later trial showed successful retrieval. A delay in applying settings remains a hypothesis.

The [local test](assets/site/scripts/test-shared.mjs) simulates a client retaining its catalog and checks response fields and call order. Use the [client verification guide](references/clients.md) to assess actual model selection and reuse across turns. Compare call history and returned data with the answer. HTTP 200 alone establishes neither tool success nor client identity.

## Other decisions

- **Procedures and knowledge** are separate so multiple skills can reuse a record. A known ID also lets the client retrieve knowledge directly.
- **Observed limitation.** A workspace instruction file in one Cloud task was absent from another. Onboarding does not depend on task-local files.
- **Considered and set aside.** A resident loader still needs its own trigger. Distributing triggers separately requires redistribution for new skills. Per-user Git setup and a debug-only source parameter add onboarding steps. Mandatory execution hooks would pursue a guarantee beyond the goal.
- **Untested.** Whether MCP initialization `instructions` reach the model remains open. Setup does not rely on them.

This implementation targets OpenAI environments only. It uses ChatGPT Sites Workers, D1, authentication and plugin integration. Context-based selection followed by on-demand retrieval may transfer to other systems. No third-party client has been verified.
