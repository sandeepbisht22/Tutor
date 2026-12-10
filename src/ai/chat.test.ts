import { describe, expect, it } from "vitest";
import type { DocNode } from "../domain/types";
import { buildChatMessages, chatBudget, modelLabel, noteAsMarkdown, type ChatTurn } from "./chat";

describe("naming the model that answered", () => {
  it("says which model and where it runs", () => {
    expect(modelLabel({ id: "claude-code", label: "Claude Code", kind: "cloud", model: "sonnet" })).toBe("Claude Sonnet · your Claude plan");
    expect(modelLabel({ id: "builtin", label: "Tutor's built-in AI", kind: "local", model: "Qwen3 8B" })).toBe("Qwen3 8B · on this computer");
    expect(modelLabel({ id: "ollama", label: "Ollama", kind: "local", model: "qwen3:8b" })).toBe("qwen3:8b · Ollama");
    expect(modelLabel({ id: "openai", label: "ChatGPT (OpenAI API)", kind: "cloud", model: "gpt-x" })).toBe("gpt-x · ChatGPT (OpenAI API)");
  });
});

const text = (value: string, marks?: string[]): DocNode => ({ type: "text", text: value, marks: marks?.map((type) => ({ type })) });
const paragraph = (...content: DocNode[]): DocNode => ({ type: "paragraph", content });
const item = (...content: DocNode[]): DocNode => ({ type: "listItem", content });
const doc = (...content: DocNode[]): DocNode => ({ type: "doc", content });

describe("a note as the model reads it", () => {
  it("keeps the note's structure as Markdown", () => {
    const note = doc(
      { type: "heading", attrs: { level: 2 }, content: [text("Locks")] },
      paragraph(text("A "), text("mutex", ["bold"]), text(" guards "), text("data", ["code"]), text(".")),
      { type: "bulletList", content: [item(paragraph(text("one")), { type: "bulletList", content: [item(paragraph(text("inner")))] }), item(paragraph(text("two")))] },
      { type: "orderedList", content: [item(paragraph(text("first"))), item(paragraph(text("second")))] },
      { type: "blockquote", content: [paragraph(text("quoted"))] },
      { type: "codeBlock", attrs: { language: "rust" }, content: [text("let x = 1;")] },
      { type: "horizontalRule" },
      { type: "figure", attrs: { description: "A diagram of a lock", annotations: [{ id: "a", kind: "text", x: 0, y: 0, w: 0, h: 0, text: "owner" }] } },
      paragraph(),
    );
    expect(noteAsMarkdown(note)).toBe(
      [
        "## Locks",
        "A **mutex** guards `data`.",
        "- one\n  - inner\n- two",
        "1. first\n2. second",
        "> quoted",
        "```rust\nlet x = 1;\n```",
        "---",
        "[Image: A diagram of a lock. Labels: owner]",
      ].join("\n\n"),
    );
  });

  it("is empty for an empty note", () => {
    expect(noteAsMarkdown(doc(paragraph()))).toBe("");
  });
});

describe("what a chat request sends", () => {
  const context = { topicName: "Operating systems", noteTitle: "Concurrency", noteDoc: doc(paragraph(text("A mutex is a lock."))) };

  it("gives the model the topic and the note, then the conversation", () => {
    const history: ChatTurn[] = [
      { role: "user", content: "What is a mutex?" },
      { role: "assistant", content: "A lock." },
      { role: "user", content: "And a semaphore?" },
    ];
    const messages = buildChatMessages({ context, history, budget: chatBudget("cloud") });

    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toContain("Operating systems");
    expect(messages[0].content).toContain('<note title="Concurrency">\nA mutex is a lock.\n</note>');
    expect(messages.slice(1)).toEqual(history);
  });

  it("says so when the note is still empty", () => {
    const messages = buildChatMessages({
      context: { ...context, noteDoc: doc(paragraph()) },
      history: [{ role: "user", content: "hi" }],
      budget: chatBudget("cloud"),
    });
    expect(messages[0].content).toContain("(The note is empty so far.)");
  });

  it("leaves out the oldest messages when the conversation is too long for the model", () => {
    const long = "x".repeat(3000);
    const history: ChatTurn[] = [
      { role: "user", content: `old question ${long}` },
      { role: "assistant", content: `old answer ${long}` },
      { role: "user", content: `recent question ${long}` },
      { role: "assistant", content: `recent answer ${long}` },
      { role: "user", content: "newest" },
    ];
    const messages = buildChatMessages({ context, history, budget: { noteChars: 1000, totalChars: 9000, maxTokens: 100 } });
    const sent = messages.slice(1).map((m) => m.content.slice(0, 13));

    expect(sent).toEqual(["recent questi", "recent answer", "newest"]);
  });

  it("always starts the conversation with one of the student's messages", () => {
    const history: ChatTurn[] = [
      { role: "user", content: "q".repeat(5000) },
      { role: "assistant", content: "a".repeat(100) },
      { role: "user", content: "newest" },
    ];
    const messages = buildChatMessages({ context, history, budget: { noteChars: 1000, totalChars: 4000, maxTokens: 100 } });
    expect(messages.slice(1)).toEqual([{ role: "user", content: "newest" }]);
  });

  it("shortens a long note in the middle, keeping its start and its end", () => {
    const long = doc(paragraph(text(`START ${"m".repeat(5000)} END`)));
    const messages = buildChatMessages({
      context: { ...context, noteDoc: long },
      history: [{ role: "user", content: "q" }],
      budget: { noteChars: 600, totalChars: 9000, maxTokens: 100 },
    });
    const note = messages[0].content;
    expect(note).toContain("START");
    expect(note).toContain("END");
    expect(note).toContain("part of the note is left out");
    expect(note.length).toBeLessThan(3000);
  });

  it("allows much more for cloud models than for small models on this computer", () => {
    expect(chatBudget("local").totalChars).toBeLessThan(chatBudget("cloud").totalChars);
    expect(chatBudget("local").maxTokens).toBeLessThan(chatBudget("cloud").maxTokens);
  });
});
