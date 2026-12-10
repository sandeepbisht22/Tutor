import { readSse, visibleReply } from "./stream";
import { LlmError, readError, type ChatMessage, type CompleteOptions, type FetchLike, type LlmProvider } from "./types";

/**
 * Adapter for anything that speaks the OpenAI chat-completions API:
 * Ollama, LM Studio, llama.cpp's server, and OpenAI itself.
 */
export interface OpenAiCompatibleConfig {
  id: string;
  label: string;
  kind: "local" | "cloud";
  /** up to and including the version segment, e.g. http://127.0.0.1:11434/v1 */
  baseUrl: string;
  model: string;
  apiKey?: string;
  fetch: FetchLike;
}

interface StreamChunk {
  choices?: { delta?: { content?: string | null } }[];
  error?: { message?: string } | string;
}

export function createOpenAiCompatibleProvider(config: OpenAiCompatibleConfig): LlmProvider {
  const base = config.baseUrl.replace(/\/+$/, "");

  const post = async (messages: ChatMessage[], options: CompleteOptions, stream: boolean): Promise<Response> => {
    const body: Record<string, unknown> = { model: config.model, messages, stream };
    if (options.temperature !== undefined) body.temperature = options.temperature;
    if (options.maxTokens !== undefined) {
      // OpenAI's current models take max_completion_tokens; local servers take max_tokens.
      body[config.kind === "cloud" ? "max_completion_tokens" : "max_tokens"] = options.maxTokens;
    }
    const response = await config.fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: headers(config.apiKey),
      body: JSON.stringify(body),
      signal: options.signal,
    });
    if (!response.ok) throw new LlmError(await readError(response), response.status);
    return response;
  };

  return {
    id: config.id,
    label: config.label,
    kind: config.kind,
    model: config.model,
    async complete(messages, options = {}) {
      const response = await post(messages, options, false);
      const data = (await response.json()) as { choices?: { message?: { content?: string | null } }[] };
      const text = data.choices?.[0]?.message?.content;
      if (typeof text !== "string") throw new LlmError("The model returned no text.");
      return text;
    },
    async stream(messages, options) {
      const response = await post(messages, options, true);
      if (!response.body) throw new LlmError("The model returned no text.");
      let raw = "";
      let shown = "";
      await readSse(response.body, ({ data }) => {
        if (data === "[DONE]") return;
        const chunk = parseChunk(data);
        if (chunk?.error) throw new LlmError(errorMessage(chunk.error));
        // Reasoning that a server sends separately (reasoning_content) is left out.
        const piece = chunk?.choices?.[0]?.delta?.content;
        if (typeof piece !== "string" || piece === "") return;
        raw += piece;
        const visible = visibleReply(raw, false);
        if (visible !== shown) {
          shown = visible;
          options.onUpdate(visible);
        }
      });
      const reply = visibleReply(raw, true);
      if (reply === "") throw new LlmError("The model returned no text.");
      if (reply !== shown) options.onUpdate(reply);
      return reply;
    },
  };
}

function parseChunk(data: string): StreamChunk | null {
  try {
    return JSON.parse(data) as StreamChunk;
  } catch {
    return null; // a line that is not JSON: skip it
  }
}

function errorMessage(error: { message?: string } | string): string {
  if (typeof error === "string") return error;
  return error.message || "The model stopped with an error.";
}

/** Model ids the server offers (GET /models). */
export async function listOpenAiCompatibleModels(
  baseUrl: string,
  fetch: FetchLike,
  options: { apiKey?: string; signal?: AbortSignal } = {},
): Promise<string[]> {
  const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/models`, {
    method: "GET",
    headers: headers(options.apiKey),
    signal: options.signal,
  });
  if (!response.ok) throw new LlmError(await readError(response), response.status);
  const data = (await response.json()) as { data?: { id?: unknown }[] };
  return (data.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string");
}

function headers(apiKey?: string): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) h.Authorization = `Bearer ${apiKey}`;
  return h;
}
