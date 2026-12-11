import { DurableObject } from "cloudflare:workers";
import { MODEL, buildChatMessages, responseText, type ChatMessage } from "./llm";

const HISTORY_WINDOW = 20; // messages sent to the LLM as short-term context
const MAX_FACTS = 50; // long-term memory cap per session

/**
 * One instance per chat session (addressed by name). Stores the conversation and the
 * long-term facts in the Durable Object's SQLite storage, so state survives restarts and
 * all requests for a session are serialized through a single object.
 */
export class ChatSession extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS facts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fact TEXT NOT NULL,
      norm TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL)`);
  }

  async chat(sessionId: string, message: string): Promise<{ reply: string }> {
    const history = this.recentMessages();
    const facts = this.listFacts();
    const result = await this.env.AI.run(MODEL, {
      messages: buildChatMessages(facts, history, message),
      max_tokens: 512,
    });
    const reply = responseText(result) || "Sorry, I couldn't come up with a response. Please try again.";

    const now = Date.now();
    this.sql.exec("INSERT INTO messages (role, content, created_at) VALUES ('user', ?, ?)", message, now);
    this.sql.exec("INSERT INTO messages (role, content, created_at) VALUES ('assistant', ?, ?)", reply, now);

    // Memory extraction runs asynchronously in a Workflow so the user isn't kept waiting.
    await this.env.MEMORY_WORKFLOW.create({ params: { sessionId, userMessage: message, assistantReply: reply } });
    return { reply };
  }

  history(): { messages: ChatMessage[]; facts: string[] } {
    const messages = this.sql
      .exec<{ role: ChatMessage["role"]; content: string }>("SELECT role, content FROM messages ORDER BY id")
      .toArray();
    return { messages, facts: this.listFacts() };
  }

  /** Called by MemoryWorkflow. Duplicate facts (case-insensitive) are ignored; oldest facts are evicted past the cap. */
  addFacts(facts: string[]): number {
    let added = 0;
    for (const fact of facts) {
      const cursor = this.sql.exec(
        "INSERT OR IGNORE INTO facts (fact, norm, created_at) VALUES (?, ?, ?)",
        fact,
        fact.toLowerCase(),
        Date.now(),
      );
      if (cursor.rowsWritten > 0) added++;
    }
    this.sql.exec("DELETE FROM facts WHERE id NOT IN (SELECT id FROM facts ORDER BY id DESC LIMIT ?)", MAX_FACTS);
    return added;
  }

  reset(): void {
    this.sql.exec("DELETE FROM messages");
    this.sql.exec("DELETE FROM facts");
  }

  private recentMessages(): ChatMessage[] {
    return this.sql
      .exec<{ role: ChatMessage["role"]; content: string }>(
        "SELECT role, content FROM (SELECT id, role, content FROM messages ORDER BY id DESC LIMIT ?) ORDER BY id",
        HISTORY_WINDOW,
      )
      .toArray();
  }

  private listFacts(): string[] {
    return this.sql.exec<{ fact: string }>("SELECT fact FROM facts ORDER BY id").toArray().map((r) => r.fact);
  }
}
