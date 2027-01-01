# 共通ナレッジ MCP

[English](README.md) | 日本語（原本）

**OpenAI 環境専用です。** 共通ナレッジ MCP に登録したスキルやナレッジを、ローカルの Codex、Codex Cloud、Dot、ChatGPT で共有できます。スキルとナレッジは自分専用の ChatGPT Sites にまとめます。

> **重要** この実装は、ChatGPT Sites のバックエンドで Cloudflare D1 を使用し、Worker から D1 に直接アクセスできることを前提としています。バックエンドの変更によって D1 が使えなくなった場合や、Worker からの直接アクセスが禁止された場合は、この MCP は動作しなくなります。

## はじめ方

次の一文を Sites が使える Codex に送ってください。インストールコマンドは不要です。

> https://github.com/sonodar/skills/blob/codex-shared-knowledge-mcp/1.0/skills/codex-shared-knowledge-mcp/SKILL.ja.md を読んで、共通ナレッジ MCP を私専用にセットアップして。接続を確認し、各環境に貼る短い設定文を出して。

新規導入時に **日本語 / English** を一度選びます。依頼に「英語でインストール」などと明記すれば選択を省けます。

既に使っている場合は同じ Site に接続します。各環境の初回設定と、画面で求められた接続承認だけ行ってください。別のチャットで追加・変更したスキルを今のチャットの一覧に反映するには「スキル同期して」と伝えます。

[4環境の設定・動作確認](references/clients.ja.md) · [配布用ソース](assets/site/)

削除は管理画面または MCP から行えます。[サンプルの片付け](references/clients.ja.md#削除とサンプルの片付け)

所有者限定で使ってください。同じ Site の利用者は全員が同じデータを読み書きできます。

[設計根拠｜なぜ一覧を一度読むだけでスキルを選べるのか（英語）](DESIGN.md)
