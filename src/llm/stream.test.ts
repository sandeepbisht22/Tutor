import { describe, expect, it } from "vitest";
import { createAnthropicProvider } from "./anthropic";
import { createOpenAiCompatibleProvider } from "./openaiCompatible";
import { readSse, streamReply, visibleReply, type SseEvent } from "./stream";
import { LlmError, type FetchLike, type LlmProvider } from "./types";

/** A response whose body arrives in the given pieces, the way a network delivers it. */
function streamed(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status, headers: { "Content-Type": "text/event-stream" } });
}

function fakeFetch(response: () => Response) {
  const bodies: unknown[] = [];
  const fetch: FetchLike = async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return response();
  };
  return { fetch, bodies };
}

const openAiChunk = (delta: Record<string, unknown>) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;

describe("reading server-sent events", () => {
  it("joins events that arrive split across pieces", async () => {
    const events: SseEvent[] = [];
    const response = streamed(['event: a\r\nda', 'ta: {"x":1}\r\n', "\r\n: a comment\n\ndata: two\ndata: lines\n\n", "data: last"]);
    await readSse(response.body!, (event) => events.push(event));
    expect(events).toEqual([
      { event: "a", data: '{"x":1}' },
      { event: "", data: "two\nlines" },
      { event: "", data: "last" },
    ]);
  });
});

describe("hiding a model's thinking while it streams", () => {
  it("leaves ordinary text alone", () => {
    expect(visibleReply("A mutex is a lock.", false)).toBe("A mutex is a lock.");
  });

  it("hides a finished thinking block", () => {
    expect(visibleReply("<think>let me see</think>\n\nA mutex is a lock.", false)).toBe("A mutex is a lock.");
  });

  it("hides a thinking block that is still being written", () => {
    expect(visibleReply("<think>let me see what a mut", false)).toBe("");
  });

  it("holds back what could be the start of a thinking tag until it is clear", () => {
    expect(visibleReply("a <thi", false)).toBe("a");
    expect(visibleReply("a <thi", true)).toBe("a <thi");
    expect(visibleReply("x < y", false)).toBe("x < y");
  });

  it("drops reasoning that only shows its closing tag", () => {
    expect(visibleReply("reasoning here</think>The answer.", false)).toBe("The answer.");
  });
});

describe("streaming from an OpenAI-compatible server", () => {
  const provider = (fetch: FetchLike) =>
    createOpenAiCompatibleProvider({ id: "ollama", label: "Ollama", kind: "local", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen3:8b", fetch });

  it("asks for a stream and reports the reply as it grows", async () => {
    const { fetch, bodies } = fakeFetch(() =>
      streamed([
        openAiChunk({ role: "assistant", content: "" }),
        openAiChunk({ reasoning_content: "hmm" }),
        openAiChunk({ content: "A mu" }),
        openAiChunk({ content: "tex is" }),
        openAiChunk({ content: " a lock." }),
        "data: [DONE]\n\n",
      ]),
    );
    const updates: string[] = [];
    const reply = await provider(fetch).stream!([{ role: "user", content: "What is a mutex?" }], {
      maxTokens: 100,
      onUpdate: (text) => updates.push(text),
    });

    expect(reply).toBe("A mutex is a lock.");
    expect(updates).toEqual(["A mu", "A mutex is", "A mutex is a lock."]);
    expect(bodies[0]).toMatchObject({ model: "qwen3:8b", stream: true, max_tokens: 100 });
  });

  it("keeps a model's thinking out of the reply", async () => {
    const { fetch } = fakeFetch(() =>
      streamed([openAiChunk({ content: "<think>first" }), openAiChunk({ content: " I think</think>" }), openAiChunk({ content: "Answer." })]),
    );
    const updates: string[] = [];
    const reply = await provider(fetch).stream!([{ role: "user", content: "q" }], { onUpdate: (text) => updates.push(text) });
    expect(reply).toBe("Answer.");
    expect(updates).toEqual(["Answer."]);
  });

  it("fails with the server's reason", async () => {
    const { fetch } = fakeFetch(() => new Response("model not found", { status: 404 }));
    await expect(provider(fetch).stream!([{ role: "user", content: "q" }], { onUpdate: () => undefined })).rejects.toThrow(LlmError);
  });

  it("fails when the stream reports an error", async () => {
    const { fetch } = fakeFetch(() => streamed([openAiChunk({ content: "Hal" }), `data: ${JSON.stringify({ error: { message: "out of memory" } })}\n\n`]));
    await expect(provider(fetch).stream!([{ role: "user", content: "q" }], { onUpdate: () => undefined })).rejects.toThrow("out of memory");
  });

  it("fails when the model says nothing", async () => {
    const { fetch } = fakeFetch(() => streamed([openAiChunk({ content: "<think>only thinking</think>" }), "data: [DONE]\n\n"]));
    await expect(provider(fetch).stream!([{ role: "user", content: "q" }], { onUpdate: () => undefined })).rejects.toThrow("no text");
  });
});

describe("streaming from Claude through the Anthropic API", () => {
  const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

  it("reports text as it arrives and sends the system prompt separately", async () => {
    const { fetch, bodies } = fakeFetch(() =>
      streamed([
        event("message_start", { type: "message_start", message: {} }),
        event("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "hm" } }),
        event("content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Hello" } }),
        event("content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: " there" } }),
        event("message_stop", { type: "message_stop" }),
      ]),
    );
    const updates: string[] = [];
    const reply = await createAnthropicProvider({ apiKey: "k", model: "claude-x", fetch }).stream!(
      [
        { role: "system", content: "Be kind." },
        { role: "user", content: "hi" },
      ],
      { onUpdate: (text) => updates.push(text) },
    );
    expect(reply).toBe("Hello there");
    expect(updates).toEqual(["Hello", "Hello there"]);
    expect(bodies[0]).toMatchObject({ stream: true, system: "Be kind.", messages: [{ role: "user", content: "hi" }] });
  });

  it("fails when the stream reports an error", async () => {
    const { fetch } = fakeFetch(() => streamed([event("error", { type: "error", error: { type: "overloaded_error", message: "Overloaded" } })]));
    await expect(
      createAnthropicProvider({ apiKey: "k", model: "claude-x", fetch }).stream!([{ role: "user", content: "hi" }], { onUpdate: () => undefined }),
    ).rejects.toThrow("Overloaded");
  });
});

describe("streamReply", () => {
  it("uses a provider's stream when it has one", async () => {
    const provider: LlmProvider = {
      id: "x",
      label: "X",
      kind: "local",
      model: "m",
      complete: async () => "whole",
      stream: async (_messages, options) => {
        options.onUpdate("pie");
        options.onUpdate("piece");
        return "piece";
      },
    };
    const updates: string[] = [];
    expect(await streamReply(provider, [], { onUpdate: (text) => updates.push(text) })).toBe("piece");
    expect(updates).toEqual(["pie", "piece"]);
  });

  it("answers in one piece when the provider cannot stream", async () => {
    const provider: LlmProvider = { id: "x", label: "X", kind: "local", model: "m", complete: async () => "<think>x</think>whole" };
    const updates: string[] = [];
    expect(await streamReply(provider, [], { onUpdate: (text) => updates.push(text) })).toBe("whole");
    expect(updates).toEqual(["whole"]);
  });
});
