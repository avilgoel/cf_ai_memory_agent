// Pure prompt/response helpers (no Cloudflare runtime imports, so they are unit-testable).

export const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export type Role = "system" | "user" | "assistant";
export interface ChatMessage {
  role: Role;
  content: string;
}

export const MAX_FACTS_PER_TURN = 5;
export const MAX_FACT_LENGTH = 200;

const SYSTEM_PROMPT = `You are a helpful, concise assistant with long-term memory.
You are given facts you previously learned about the user. Use them naturally when relevant,
but never invent facts that are not listed. If the user asks what you remember, list the facts.`;

export function buildChatMessages(facts: string[], history: ChatMessage[], userMessage: string): ChatMessage[] {
  const memory = facts.length
    ? `Known facts about the user:\n${facts.map((f) => `- ${f}`).join("\n")}`
    : "You don't know anything about the user yet.";
  return [
    { role: "system", content: `${SYSTEM_PROMPT}\n\n${memory}` },
    ...history,
    { role: "user", content: userMessage },
  ];
}

const EXTRACTION_PROMPT = `You extract long-term memories about the USER from one chat exchange.
Return ONLY a JSON array of short, self-contained facts in third person, e.g.
["The user's name is Priya", "The user is preparing for system design interviews"].
Only include stable, useful facts the user stated about themselves (name, preferences, goals, background).
Ignore questions, small talk and anything the assistant said. If there is nothing worth remembering, return [].`;

export function buildExtractionMessages(userMessage: string, assistantReply: string): ChatMessage[] {
  return [
    { role: "system", content: EXTRACTION_PROMPT },
    { role: "user", content: `USER: ${userMessage}\nASSISTANT: ${assistantReply}` },
  ];
}

/** Workers AI text models return `{ response: string }`; tolerate other shapes defensively. */
export function responseText(result: unknown): string {
  if (typeof result === "string") return result.trim();
  if (result && typeof result === "object" && "response" in result) {
    const r = (result as { response: unknown }).response;
    if (typeof r === "string") return r.trim();
    if (r !== undefined && r !== null) return JSON.stringify(r);
  }
  return "";
}

/** Pulls the first JSON array of strings out of model output (models sometimes wrap it in prose/code fences). */
export function parseFacts(raw: string): string[] {
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of parsed) {
    if (typeof item !== "string") continue;
    const fact = item.trim().replace(/\s+/g, " ");
    const key = fact.toLowerCase();
    if (fact.length < 3 || fact.length > MAX_FACT_LENGTH || seen.has(key)) continue;
    seen.add(key);
    out.push(fact);
    if (out.length === MAX_FACTS_PER_TURN) break;
  }
  return out;
}
