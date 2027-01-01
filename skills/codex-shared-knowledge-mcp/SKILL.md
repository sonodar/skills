---
name: codex-shared-knowledge-mcp
description: OpenAI environments only. Set up or verify a private ChatGPT Sites MCP server for sharing reusable skills and knowledge across ChatGPT, Dot and Codex. Use for deployment and onboarding, not routine skill invocation.
---

# Shared Knowledge MCP

First identify whether the user wants installation, connection to an existing server, or verification. No loader is needed after setup.

## Installation from a post or URL

When the user requests installation, fetch the linked revision (default main) from sonodar/skills on GitHub and resolve relative links from skills/codex-shared-knowledge-mcp/. Prefer supplied or installed files only if no revision was specified or they match the requested revision. Perform setup yourself without requiring the user to install a CLI or prepare a checkout. A request to summarize a post does not authorize deployment.

First inspect connected plugins and owned Sites. Reuse a compatible server if present. Clarify before creating anything if there are multiple candidates or discovery fails. For a first-time personal setup with no existing server, proceed with fresh installation. Handle the technical steps yourself.

## Installation language

Before creating a new Site, ask once and wait for the answer. Skip the question if the user explicitly chose an installation language. Never infer the choice from the conversation, post or linked document.

> インストール言語を選んでください。 / Choose the installation language.
>
> **日本語** · **English**

| Choice | Setup command | Client instructions and verification | Optional examples |
| --- | --- | --- | --- |
| 日本語 | `npm run configure -- ja` | [日本語](references/clients.ja.md) | [日本語](assets/site/examples.json) |
| English | `npm run configure -- en` | [English](references/clients.md) | [English](assets/site/examples.en.json) |

Continue in the selected language. When connecting to or verifying an existing Site, reuse its configured language without asking again. Preserve the configuration and stored records.

## Fresh installation

1. Confirm that ChatGPT Sites with Worker, D1 and MCP publishing is available. If unavailable, report the missing capability and provide the [template](assets/site/). Do not substitute another host. If a server already exists, use its plugin. This initial schema cannot migrate an existing database.
2. For a requested new installation, use the host's Sites workflow to create one owner-only Worker Site named Shared Knowledge MCP. Copy the template contents into the Site source root. Keep the assigned project ID and any platform metadata. Set `d1` to `DB`, include `mcp` in `capabilities`, and omit `static` in `.openai/hosting.json`. Never put the project ID in the distribution repository.
3. In the Site source root use Node 24 to run the selected setup command above. Keep the generated `language.txt` in the Site source. Run `npm test` and `npm run build`. Publish privately using the Sites workflow with the generated manifest, `dist/server/index.js` and `drizzle/0000_shared.sql`. Leave examples out of the deployment archive. Confirm owner-only access, deployment and the MCP connection. Every authenticated Site user can read and write this DB. Never make this template public.
4. Connect the Site-generated plugin. Verify the nine tool descriptions and the admin page in the chosen language and check that the initial list is empty. Only register the matching examples from the table if requested. Never overwrite a conflicting record. Give the user the client instruction with their plugin name and the verification steps.
5. Report the Site URL, access scope, checks actually run, and unverified client behavior. Keep client settings separate from the server. Do not install startup scripts, per-skill tools or repository instructions.
