# Prompts

Built this with GitHub Copilot in VS Code. Below are the prompts I used as I worked through the design, implementation, and testing.

### 1. Project setup & architecture

> I want to build a chat assistant with long-term memory on Cloudflare using Llama 3.3 on Workers AI, Durable Objects, Workflows, and Workers Static Assets.
>
> Before we write the handlers, let's set up `package.json`, `tsconfig.json`, and `wrangler.jsonc` with this layout:
> - `src/index.ts` for routing `/api/*` and serving `./public` via static assets
> - `src/session.ts` as a SQLite-backed Durable Object (one per session) so each chat has serialized writes and durable history + facts
> - `src/workflow.ts` as a Cloudflare Workflow that runs after each turn to extract facts asynchronously, so replies stay fast and Workers AI retries happen per step
> - `src/llm.ts` for prompts and response parsing with no Cloudflare runtime imports so we can unit-test it directly with Vitest
>
> Keep devDependencies minimal (wrangler, typescript, vitest) and enable observability in `wrangler.jsonc`.

### 2. Prompt helpers & parsing

> Let's implement `src/llm.ts` first using `@cf/meta/llama-3.3-70b-instruct-fp8-fast`.
>
> We need:
> - `buildChatMessages` that puts known facts into the system prompt and tells the model not to make up facts it doesn't have
> - `buildExtractionMessages` that asks the model for a JSON array of short third-person facts the user shared about themselves (name, goals, preferences, background), ignoring small talk or anything the assistant said, returning `[]` if nothing is worth keeping
> - `responseText` to safely pull the text out of the Workers AI `{ response }` object
> - `parseFacts` to extract the JSON array from model output. Models sometimes wrap JSON in prose or markdown code fences, so slice out the array safely, return `[]` on bad JSON, normalize whitespace, drop duplicates case-insensitively, and cap it at 5 facts per turn (max 200 chars each).
>
> Add unit tests in `test/llm.test.ts` covering fenced JSON, malformed output, deduping/caps, and message ordering.

### 3. Durable Object & Workflow

> Now let's build `src/session.ts` and `src/workflow.ts`.
>
> In `ChatSession`, use `ctx.storage.sql` with a `messages` table and a `facts` table. For `facts`, store a lowercased `norm` column with a `UNIQUE` constraint and use `INSERT OR IGNORE` so deduplication happens in SQLite. Keep the chat context window to the last 20 messages (in chronological order) and cap stored facts at 50 by evicting the oldest ones. After saving the user message and assistant reply, kick off `MemoryWorkflow` without blocking the response.
>
> In `MemoryWorkflow`, split it into two `step.do` calls: `"extract facts"` with 3 retries and exponential backoff (5s delay, 1m timeout), and `"persist facts"` which calls `ChatSession.addFacts()` over RPC. Skip the second step if no facts came back.

### 4. Worker API & validation

> Wire up `src/index.ts` with `POST /api/chat`, `GET /api/history`, and `POST /api/reset`, and fall through to `env.ASSETS.fetch(request)` for everything else.
>
> Validate `sessionId` against `^[A-Za-z0-9-]{8,64}$` and trim/check `message` is 1 to 4000 chars. Return clean JSON `400`s for bad input, `404` for unknown `/api/` routes, and `500` on unexpected errors without leaking stack traces.

### 5. Chat + voice UI

> Build a simple static UI in `public/` (plain HTML/CSS/JS, no build step): chat panel on the left, a "What I remember" sidebar on the right, and a "New session" button in the header.
>
> Store a `crypto.randomUUID()` session ID in `localStorage` and load `/api/history` on startup. Never use `innerHTML` for messages or facts, always use `textContent` since model output is untrusted. Add voice input using `SpeechRecognition` / `webkitSpeechRecognition` and keep the mic button hidden in browsers that don't support it.

### 6. Async memory refresh in the UI

> Since the memory workflow finishes a few seconds after `/api/chat` returns, let's poll `/api/history` at 3s and 8s after each reply so new facts show up in the sidebar automatically. Also disable the Send button and show a `Thinking…` state while a request is in flight.

### 7. Type-check, unit tests & local smoke test

> Run `npm install`, `npm run types`, `npm run typecheck`, `npm test`, and `npx wrangler deploy --dry-run`. Fix anything that fails.
>
> Then start `wrangler dev` locally and sanity-check the static UI, `/api/history`, `/api/reset`, invalid `sessionId` / empty message `400`s, and a `404` route. (If local dev blocks on the remote AI binding without login, use a temp config without `ai` to test the non-AI routes and remove it after.)

### 8. Docs, deploy & live test

> Write a concise `README.md` with the architecture diagram, why we used Durable Objects + Workflows + a pure `llm.ts`, local run steps, deploy steps, and the API table.
>
> Then deploy with `npx wrangler deploy`, add the live `workers.dev` URL to `README.md`, and test the live deployment end-to-end: send a message introducing myself, wait a few seconds for the workflow to populate `/api/history`, then ask "What do you remember about me?" to verify memory recall works.


