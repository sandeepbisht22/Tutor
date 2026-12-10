import { describe, expect, it } from "vitest";
import { claudeCodePrompt, createClaudeCodeProvider, parseClaudeLine, type ClaudeCodeRequest, type ClaudeCodeRunner } from "./claudeCode";
import { LlmError } from "./types";

// Lines in the shape Claude Code 2.1 prints with --output-format stream-json --include-partial-messages
const line = (value: unknown) => JSON.stringify(value);
const INIT = line({ type: "system", subtype: "init", model: "claude-sonnet", tools: [], mcp_servers: [] });
const delta = (text: string) =>
  line({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
const THINKING = line({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "hmm" } } });
const ASSISTANT = line({ type: "assistant", message: { content: [{ type: "text", text: "Hello there" }] } });
const result = (text: string, isError = false) => line({ type: "result", subtype: "success", is_error: isError, result: text });

/** A pretend `claude` program that prints the given lines and exits. */
function fakeRunner(lines: string[], exit: { code?: number | null; stderr?: string } = {}) {
  const requests: ClaudeCodeRequest[] = [];
  const runner: ClaudeCodeRunner = {
    async run(request, onLine, signal) {
      requests.push(request);
      for (const text of lines) {
        if (signal?.aborted) return { code: null, stderr: "", cancelled: true };
        onLine(text);
      }
      return { code: exit.code === undefined ? 0 : exit.code, stderr: exit.stderr ?? "", cancelled: false };
    },
  };
  return { runner, requests };
}

describe("reading Claude Code's output", () => {
  it("picks out the answer's text as it is written", () => {
    expect(parseClaudeLine(delta("Hel"))).toEqual({ kind: "text", text: "Hel" });
  });

  it("skips thinking, set-up lines and anything that is not JSON", () => {
    expect(parseClaudeLine(THINKING)).toEqual({ kind: "other" });
    expect(parseClaudeLine(INIT)).toEqual({ kind: "other" });
    expect(parseClaudeLine(ASSISTANT)).toEqual({ kind: "other" });
    expect(parseClaudeLine("not json")).toEqual({ kind: "other" });
  });

  it("reads the final result, good or bad", () => {
    expect(parseClaudeLine(result("Hello"))).toEqual({ kind: "result", ok: true, text: "Hello" });
    expect(parseClaudeLine(result("There's an issue with the selected model", true))).toEqual({
      kind: "result",
      ok: false,
      text: "There's an issue with the selected model",
    });
  });
});

describe("turning a conversation into one prompt for Claude Code", () => {
  it("passes a single question as it is, with the system prompt kept apart", () => {
    expect(
      claudeCodePrompt([
        { role: "system", content: "You are a tutor." },
        { role: "user", content: "What is a mutex?" },
      ]),
    ).toEqual({ system: "You are a tutor.", prompt: "What is a mutex?" });
  });

  it("writes earlier turns out in order before the newest message", () => {
    const { system, prompt } = claudeCodePrompt([
      { role: "system", content: "S" },
      { role: "user", content: "Q1" },
      { role: "assistant", content: "A1" },
      { role: "user", content: "Q2" },
    ]);
    expect(system).toBe("S");
    expect(prompt).toContain("<user>\nQ1\n</user>");
    expect(prompt).toContain("<assistant>\nA1\n</assistant>");
    expect(prompt.indexOf("Q1")).toBeLessThan(prompt.indexOf("A1"));
    expect(prompt.trimEnd().endsWith("Q2")).toBe(true);
  });
});

describe("Claude Code as a model provider", () => {
  it("streams the answer and passes the model and prompts to the program", async () => {
    const { runner, requests } = fakeRunner([INIT, THINKING, delta("Hello"), delta(" there"), ASSISTANT, result("Hello there")]);
    const provider = createClaudeCodeProvider({ model: "sonnet", runner });
    const updates: string[] = [];
    const reply = await provider.stream!(
      [
        { role: "system", content: "Be kind." },
        { role: "user", content: "hi" },
      ],
      { onUpdate: (text) => updates.push(text) },
    );

    expect(reply).toBe("Hello there");
    expect(updates).toEqual(["Hello", "Hello there"]);
    expect(requests).toEqual([{ model: "sonnet", system: "Be kind.", prompt: "hi" }]);
    expect(provider).toMatchObject({ id: "claude-code", kind: "cloud", model: "sonnet" });
  });

  it("answers in one piece too", async () => {
    const { runner } = fakeRunner([delta("ready"), result("ready")]);
    expect(await createClaudeCodeProvider({ model: "haiku", runner }).complete([{ role: "user", content: "x" }])).toBe("ready");
  });

  it("uses the final result when no pieces arrived", async () => {
    const { runner } = fakeRunner([INIT, result("Only at the end")]);
    expect(await createClaudeCodeProvider({ model: "haiku", runner }).complete([{ role: "user", content: "x" }])).toBe("Only at the end");
  });

  it("fails with Claude Code's own explanation", async () => {
    const { runner } = fakeRunner([INIT, result("There's an issue with the selected model (opus).", true)], { code: 1 });
    await expect(createClaudeCodeProvider({ model: "opus", runner }).complete([{ role: "user", content: "x" }])).rejects.toThrow(
      "There's an issue with the selected model (opus).",
    );
  });

  it("explains how to sign in when Claude Code is not signed in", async () => {
    const { runner } = fakeRunner([result("Invalid API key · Please run /login", true)], { code: 1 });
    await expect(createClaudeCodeProvider({ model: "sonnet", runner }).complete([{ role: "user", content: "x" }])).rejects.toThrow(
      /not signed in/,
    );
  });

  it("fails clearly when the program stops without an answer", async () => {
    const { runner } = fakeRunner([], { code: 2, stderr: "error: unknown option '--frobnicate'" });
    const failure = createClaudeCodeProvider({ model: "sonnet", runner }).complete([{ role: "user", content: "x" }]);
    await expect(failure).rejects.toThrow(LlmError);
    await expect(failure).rejects.toThrow("unknown option");
  });

  it("stops when asked", async () => {
    const controller = new AbortController();
    controller.abort();
    const { runner } = fakeRunner([delta("never")]);
    await expect(
      createClaudeCodeProvider({ model: "sonnet", runner }).stream!([{ role: "user", content: "x" }], {
        onUpdate: () => undefined,
        signal: controller.signal,
      }),
    ).rejects.toThrow("Stopped");
  });
});
