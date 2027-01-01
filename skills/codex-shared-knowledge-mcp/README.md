# Shared Knowledge MCP

English | [日本語（原本）](README.ja.md)

**For OpenAI environments only.** You can share skills and knowledge saved through Shared Knowledge MCP across local Codex, Codex Cloud, Dot and ChatGPT. Your private ChatGPT Site stores your skills and knowledge.

> **Important** This implementation relies on ChatGPT Sites using Cloudflare D1 as its database backend and allowing the Worker to access D1 directly. This MCP server will stop working if a backend change removes D1 support or ChatGPT Sites blocks direct access from the Worker.

## Get started

Send this request to Codex with Sites access. No installation command is required.

> Read https://github.com/sonodar/skills/blob/codex-shared-knowledge-mcp/1.0/skills/codex-shared-knowledge-mcp/SKILL.md and set up Shared Knowledge MCP for my private use. Verify the connection and give me a short setup instruction for each client.

Choose **日本語 / English** once during setup. Include your choice in the request to skip the question.

If you already use the service, connect to the same Site. Complete any connection approvals and save the instructions once per client. Ask to sync skills to refresh the current list after adding or changing a skill in another chat.

[Client setup and verification](references/clients.md) · [Source template](assets/site/)

Delete records from the admin page or through MCP. [Example cleanup](references/clients.md#deletion-and-example-cleanup)

Keep the Site owner-only. All Site users can read and write the same data.

[Design rationale | How one catalog read supports later skill selection](DESIGN.md)
