CREATE TABLE skills (
 name TEXT PRIMARY KEY, description TEXT NOT NULL, body TEXT NOT NULL,
 enabled INTEGER NOT NULL, allow_implicit_invocation INTEGER NOT NULL,
 resources TEXT NOT NULL, version INTEGER NOT NULL, nonce TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE knowledge (
 id TEXT PRIMARY KEY, body TEXT NOT NULL, nonce TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE VIRTUAL TABLE knowledge_fts USING fts5(id UNINDEXED, body, tokenize='trigram');
