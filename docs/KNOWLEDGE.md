# Knowledge Base & Universal Search — design and API contract

## What it does

* **Knowledge Base**: upload documents (PDF, Word `.docx`, Excel `.xlsx`, CSV, Markdown, plain text),
  import a web page by URL, or paste text. OmniDesk extracts the text, splits it into passages
  ("chunks") with their location (page, sheet, section), indexes them for keyword search and — when an
  AI provider is configured — embeds them for search by meaning.
* **Ask**: ask a question; OmniDesk retrieves the most relevant passages you may see and the AI answers
  *only* from them, citing sources as `[1]`, `[2]`… that link back to the document and location.
* **Universal Search**: one search box over your documents, your assistant conversations, agents,
  workflows, MCP tools — and, optionally, live search in connected apps (Gmail, Google Drive) through
  their read-only actions.

## Safety and privacy

* Documents are workspace data under row-level security. Each document is `private` (only its uploader)
  or `workspace` (all members). Every search and every Ask filters by what *the caller* may see.
* Per-document **AI processing switch** (`ai_allowed`, default on). When off, the document is never
  embedded and never sent to the AI (keyword search only) — for data whose terms forbid AI processing.
* Uploads: size limit (default 20 MB), type checked by content (magic bytes), zip-bomb limits for
  `.docx`/`.xlsx`, text extraction only (macros/scripts never executed). URL imports use the
  SSRF-guarded egress policy. Extracted text is untrusted: the Ask prompt tells the AI to treat it as data.
* Deleting a document deletes its file, text, chunks and embeddings.
* Processing is a durable background job (same in-API runner as workflows): status `processing` →
  `ready` | `failed`.

## Objects

`KnowledgeDocument`
```json
{ "id": "…", "title": "Q3 plan", "source_type": "file | url | text", "filename": "q3.pdf",
  "mime_type": "application/pdf", "size_bytes": 182344, "source_url": null,
  "visibility": "private | workspace", "ai_allowed": true,
  "status": "processing | ready | failed", "error": null,
  "chunk_count": 42, "char_count": 51234, "semantic": true,
  "owner": { "id", "full_name" }, "is_mine": true, "created_at": "…", "updated_at": "…" }
```
`semantic` = embeddings exist (search by meaning works for this document).

`SearchHit` (knowledge)
```json
{ "document_id": "…", "document_title": "Q3 plan", "chunk_id": "…", "location": "Page 3",
  "snippet": "…matching text…", "score": 0.031, "match": "keyword | semantic | both" }
```

## Endpoints — `/api/v1/workspaces/{workspace_id}/…`

Permission: `workspace.read` to search/ask and read visible documents; `knowledge.create`
(owner, admin, member) to add documents. Editing/deleting: the uploader, or a workspace owner/admin.

| Method & path | Body | Success |
|---|---|---|
| `GET /knowledge/documents?q=&status=` | – | `200 [KnowledgeDocument]` (visible to caller, newest first) |
| `POST /knowledge/documents` | `multipart/form-data`: `file`, optional `title`, `visibility` (`private` default), `ai_allowed` (`true`) | `201 KnowledgeDocument` (`processing`). Errors: `413 file_too_large`, `415 unsupported_file`, `402 plan_limit` |
| `POST /knowledge/documents/url` | `{ url, title?, visibility?, ai_allowed? }` | `201 KnowledgeDocument` (`422 url_not_allowed`) |
| `POST /knowledge/documents/text` | `{ title, text, visibility?, ai_allowed? }` | `201 KnowledgeDocument` |
| `GET /knowledge/documents/{id}` | – | `200 KnowledgeDocument` + `{ "chunks": [{ "id", "ordinal", "location", "text" }] }` (first 200) |
| `PATCH /knowledge/documents/{id}` | `{ title?, visibility?, ai_allowed? }` | `200 KnowledgeDocument` (turning AI off deletes the embeddings; turning it on re-embeds) |
| `DELETE /knowledge/documents/{id}` | – | `204` |
| `GET /knowledge/documents/{id}/download` | – | `200` original file (files only; `404` otherwise) |
| `POST /knowledge/search` | `{ query, limit? (≤ 30), document_ids? }` | `200 { "hits": [SearchHit], "semantic": bool }` |
| `POST /knowledge/ask` | `{ question, document_ids? }` | `200 { "answer": "Markdown with [1] citations", "sources": [{ "n": 1, …SearchHit }], "grounded": bool }`. `grounded=false` when nothing relevant was found (the answer says so; no AI call). Errors: `503 assistant_not_configured`, `402 ai_credit_limit` |
| `GET /search?q=&types=&apps=` | – | `200 UniversalResults` (below) |
| `GET /search/history` | – | `200 [{ "id", "query", "kind": "search | ask", "created_at" }]` (own, last 20) |
| `DELETE /search/history` | – | `204` (clears own history) |

`types` (comma-separated, default all): `knowledge, conversations, agents, workflows, tools`.
`apps=true` also runs live read-only searches in the caller's connected Gmail (`search_emails`) and
Google Drive (`search_files`); each is recorded in the execution log (`source: "search"`).

`UniversalResults`
```json
{ "query": "q3 budget",
  "knowledge": [SearchHit], "conversations": [{ "id", "title", "snippet", "updated_at" }],
  "agents": [{ "id", "name", "description" }], "workflows": [{ "id", "name", "description", "enabled" }],
  "tools": [{ "id", "qualified_name", "title", "source" }],
  "apps": [{ "app": "Gmail", "status": "ok | error | not_connected", "error": "…" | null,
             "items": [{ "title", "snippet", "url" | null, "date" | null }] }] }
```

AI usage: each Ask counts one AI credit (plan `ai_credits_monthly`); embedding is not counted.
Plan limits: `knowledge_documents` (number of documents) and `knowledge_storage_mb`.
