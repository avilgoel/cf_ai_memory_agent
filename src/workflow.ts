import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { MODEL, buildExtractionMessages, parseFacts, responseText } from "./llm";

export interface MemoryParams {
  sessionId: string;
  userMessage: string;
  assistantReply: string;
}

/**
 * Runs after every chat turn: asks the LLM which durable facts the user revealed and saves them
 * to the session's Durable Object. Each step is checkpointed and retried independently, so a
 * transient Workers AI failure doesn't lose the memory and a retry doesn't re-run finished steps.
 */
export class MemoryWorkflow extends WorkflowEntrypoint<Env, MemoryParams> {
  async run(event: Readonly<WorkflowEvent<MemoryParams>>, step: WorkflowStep) {
    const { sessionId, userMessage, assistantReply } = event.payload;

    const facts = await step.do(
      "extract facts",
      { retries: { limit: 3, delay: "5 seconds", backoff: "exponential" }, timeout: "1 minute" },
      async () => {
        const result = await this.env.AI.run(MODEL, {
          messages: buildExtractionMessages(userMessage, assistantReply),
          max_tokens: 256,
        });
        return parseFacts(responseText(result));
      },
    );
    if (facts.length === 0) return { stored: 0 };

    const stored = await step.do("persist facts", async () => {
      const stub = this.env.CHAT_SESSION.get(this.env.CHAT_SESSION.idFromName(sessionId));
      return await stub.addFacts(facts);
    });
    return { stored };
  }
}
