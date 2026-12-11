# cf_ai_memory_agent

**Live demo:** https://cf-ai-memory-agent.avilgoel.workers.dev

A chat assistant with **long-term memory**, built entirely on Cloudflare. The assistant remembers facts you share (your name, goals, preferences) across messages and page reloads, and shows exactly what it remembers in a side panel.

| Requirement | How it's implemented |
|---|---|
| **LLM** | Llama 3.3 70B (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) on **Workers AI** |
| **Workflow / coordination** | A **Worker** routes requests to a per-session **Durable Object**; after each turn a **Cloudflare Workflow** extracts memories in the background with per-step retries |
| **User input (chat or voice)** | Static chat UI served with **Workers Static Assets**; voice input via the browser Web Speech API |
| **Memory / state** | **Durable Object SQLite storage** holds the conversation history and the long-term facts for each session |

## Architecture

```
Browser (public/: chat UI + voice input)
   │  POST /api/chat, GET /api/history, POST /api/reset
   ▼
Worker (src/index.ts) ── validates input, routes by sessionId
   │
   ▼
ChatSession Durable Object (src/session.ts) ── one per session, SQLite storage
   │  1. loads the last 20 messages + remembered facts
   │  2. calls Llama 3.3 on Workers AI with facts in the system prompt
   │  3. stores the user message + reply
   │  4. starts a MemoryWorkflow instance (non-blocking)
   ▼
MemoryWorkflow (src/workflow.ts)
   step "extract facts"  → Llama 3.3 returns a JSON array of new facts (retried up to 3x, exponential backoff)
   step "persist facts"  → RPC to ChatSession.addFacts() (dedupes case-insensitively, caps at 50)
```

Why this split:
- **Durable Objects** give each conversation a single, strongly consistent owner, so concurrent messages in one session can't corrupt history, and the state survives restarts.
- **Workflows** take memory extraction off the request path, so replies stay fast. Each step is checkpointed, so a transient Workers AI error retries only the failed step and never loses a memory.
- `src/llm.ts` holds the prompts and parsing as pure functions (no runtime imports), so they are unit-tested.

## Run locally

Prerequisites: Node.js 18+ and a Cloudflare account. Workers AI always runs remotely, even in local dev, so you need to log in.

```bash
npm install
npx wrangler login
npm run dev          # http://localhost:8787
```

Open the URL, tell the assistant about yourself (e.g. *"I'm Avil, a backend engineer who loves Go"*), wait a few seconds, and the facts appear under **What I remember**. Ask *"What do you remember about me?"* to see the memory being used. **New session** starts a fresh memory.

## Deploy

```bash
npx wrangler deploy
```

Wrangler prints the `*.workers.dev` URL. Durable Objects (SQLite) and Workflows are available on the Workers Free plan.

## Test

```bash
npm run typecheck    # TypeScript against generated Worker types (npm run types regenerates them)
npm test             # unit tests for prompt building and LLM-output parsing
```

## API

| Method | Path | Body / query | Response |
|---|---|---|---|
| POST | `/api/chat` | `{ "sessionId": string, "message": string (1-4000 chars) }` | `{ "reply": string }` |
| GET | `/api/history` | `?sessionId=` | `{ "messages": [{role, content}], "facts": string[] }` |
| POST | `/api/reset` | `?sessionId=` | `{ "ok": true }` |

`sessionId` must match `^[A-Za-z0-9-]{8,64}$` (the UI uses `crypto.randomUUID()` stored in localStorage).

## Project layout

```
src/index.ts      Worker entry: routing + validation
src/session.ts    ChatSession Durable Object (SQLite history + facts, LLM call)
src/workflow.ts   MemoryWorkflow (fact extraction + persistence)
src/llm.ts        Model id, prompts, response parsing (pure, unit-tested)
public/           Chat UI (HTML/CSS/JS, voice input)
test/             Vitest unit tests
PROMPTS.md        AI prompts used while building this project
```
