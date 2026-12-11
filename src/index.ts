export { ChatSession } from "./session";
export { MemoryWorkflow } from "./workflow";

const SESSION_ID = /^[A-Za-z0-9-]{8,64}$/;
const MAX_MESSAGE_LENGTH = 4000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function session(env: Env, sessionId: string) {
  return env.CHAT_SESSION.get(env.CHAT_SESSION.idFromName(sessionId));
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    try {
      if (url.pathname === "/api/chat" && request.method === "POST") {
        const body = await request.json<{ sessionId?: unknown; message?: unknown }>().catch(() => null);
        const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
        const message = typeof body?.message === "string" ? body.message.trim() : "";
        if (!SESSION_ID.test(sessionId)) return json({ error: "invalid sessionId" }, 400);
        if (!message || message.length > MAX_MESSAGE_LENGTH)
          return json({ error: `message must be 1-${MAX_MESSAGE_LENGTH} characters` }, 400);
        return json(await session(env, sessionId).chat(sessionId, message));
      }

      const sessionId = url.searchParams.get("sessionId") ?? "";
      if (!SESSION_ID.test(sessionId)) return json({ error: "invalid sessionId" }, 400);

      if (url.pathname === "/api/history" && request.method === "GET") {
        return json(await session(env, sessionId).history());
      }
      if (url.pathname === "/api/reset" && request.method === "POST") {
        await session(env, sessionId).reset();
        return json({ ok: true });
      }
      return json({ error: "not found" }, 404);
    } catch (err) {
      console.error("request failed", err);
      return json({ error: "internal error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
