import { describe, expect, it } from "vitest";
import { MAX_FACTS_PER_TURN, buildChatMessages, parseFacts, responseText } from "../src/llm";

describe("parseFacts", () => {
  it("extracts a JSON array wrapped in prose / code fences", () => {
    const raw = 'Here you go:\n```json\n["The user\'s name is Avil", "The user lives in Hyderabad"]\n```';
    expect(parseFacts(raw)).toEqual(["The user's name is Avil", "The user lives in Hyderabad"]);
  });

  it("returns [] for malformed or non-array output", () => {
    expect(parseFacts("no memories")).toEqual([]);
    expect(parseFacts("[not json")).toEqual([]);
    expect(parseFacts('{"a": 1}')).toEqual([]);
  });

  it("drops non-strings, blanks, case-insensitive duplicates and caps the count", () => {
    const many = Array.from({ length: 10 }, (_, i) => `Fact number ${i}`);
    expect(parseFacts(JSON.stringify([1, " ", "Likes Go", "likes go", ...many]))).toEqual(
      ["Likes Go", ...many].slice(0, MAX_FACTS_PER_TURN),
    );
  });
});

describe("responseText", () => {
  it("reads the Workers AI { response } shape", () => {
    expect(responseText({ response: "  hi  " })).toBe("hi");
    expect(responseText({})).toBe("");
    expect(responseText(null)).toBe("");
  });
});

describe("buildChatMessages", () => {
  it("puts known facts in the system prompt and keeps history order", () => {
    const msgs = buildChatMessages(["The user likes Rust"], [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }], "next");
    expect(msgs[0].role).toBe("system");
    expect(msgs[0].content).toContain("- The user likes Rust");
    expect(msgs.slice(1).map((m) => m.content)).toEqual(["hi", "hello", "next"]);
  });
});
