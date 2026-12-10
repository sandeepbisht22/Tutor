import { createAnthropicProvider } from "../llm/anthropic";
import { createClaudeCodeProvider, DEFAULT_CLAUDE_CODE_MODEL, type ClaudeCodeRunner } from "../llm/claudeCode";
import { resolveLocalProvider } from "../llm/detect";
import { createOpenAiCompatibleProvider } from "../llm/openaiCompatible";
import type { FetchLike, LlmProvider } from "../llm/types";
import type { CloudProvider, KeyedCloudProvider, Settings } from "../repo/settings";

/** Tutor's own engine: a model Tutor downloaded and runs itself. */
export interface BuiltIn {
  /** installed, and with which model; null when not installed */
  installed(): Promise<{ modelName: string } | null>;
  /** start it if needed and wait until it can answer; resolves to its local port */
  start(): Promise<number>;
}

export interface ProviderDeps {
  fetch: FetchLike;
  /** reads the API key from the system keychain */
  getApiKey(provider: KeyedCloudProvider): Promise<string | null>;
  builtIn?: BuiltIn;
  /** runs the Claude Code program; only the desktop app can */
  claudeCode?: ClaudeCodeRunner;
  /**
   * Start Ollama if it is installed but not running. Resolves to true when it
   * is running afterwards (desktop app only).
   */
  startOllama?(): Promise<boolean>;
}

export const CLOUD_LABELS: Record<Exclude<CloudProvider, "">, string> = {
  anthropic: "Claude",
  openai: "ChatGPT",
  "claude-code": "Claude, through Claude Code",
};

type AiSettings = Pick<Settings, "aiMode" | "cloudProvider" | "cloudModel">;

/**
 * The model Tutor should use right now, following the user's choice.
 * On this computer, in this order: an AI app that is already running
 * (Ollama, LM Studio), then Tutor's built-in engine, then Ollama started by
 * Tutor. After that the connected cloud model, unless the user chose
 * "this computer only".
 * Null means "work without AI".
 */
export async function resolveProvider(settings: AiSettings, deps: ProviderDeps): Promise<LlmProvider | null> {
  if (settings.aiMode === "off") return null;
  if (settings.aiMode !== "cloud") {
    const local = await deviceProvider(deps);
    if (local || settings.aiMode === "device") return local;
  }
  return cloudProvider(settings, deps);
}

/** The parts of ProviderDeps a model on this computer needs (never the keychain). */
type DeviceDeps = Pick<ProviderDeps, "fetch" | "builtIn" | "startOllama">;

/**
 * Start Tutor's built-in engine ahead of the first request, so the first
 * suggestion does not wait for the model to load. Only when the built-in
 * engine is the model Tutor would use: not when AI is off or cloud-only, not
 * when it is not installed, and not when Ollama or LM Studio is running
 * (those come first). Resolves to true when it started the engine.
 * Finding the model may start Ollama instead (see deviceProvider), which is
 * just as welcome here.
 */
export async function warmUpBuiltIn(settings: AiSettings, deps: DeviceDeps): Promise<boolean> {
  if (!deps.builtIn || settings.aiMode === "off" || settings.aiMode === "cloud") return false;
  const local = await deviceProvider(deps);
  if (local?.id !== "builtin") return false;
  await deps.builtIn.start();
  return true;
}

/**
 * Qwen3 8B on this computer: in an AI app that is already running (Ollama,
 * LM Studio), then Tutor's built-in engine, then in Ollama if it is installed
 * but stopped (for example after a restart, when it is not set to start at
 * login), which Tutor starts itself. Other local models are not used.
 */
async function deviceProvider(deps: DeviceDeps): Promise<LlmProvider | null> {
  const find = () => resolveLocalProvider(deps.fetch);
  const running = (await find()) ?? (await builtInProvider(deps));
  if (running || !deps.startOllama) return running;
  const started = await deps.startOllama().catch(() => false);
  return started ? find() : null;
}

async function builtInProvider(deps: DeviceDeps): Promise<LlmProvider | null> {
  const builtIn = deps.builtIn;
  const installed = await builtIn?.installed().catch(() => null);
  if (!builtIn || !installed) return null;
  // The engine is started on first use and may have been stopped since, so
  // every request asks for it (a no-op when it is already running).
  const engine = async () => {
    const port = await builtIn.start();
    return createOpenAiCompatibleProvider({
      id: "builtin",
      label: "Tutor's built-in AI",
      kind: "local",
      baseUrl: `http://127.0.0.1:${port}/v1`,
      model: installed.modelName,
      fetch: deps.fetch,
    });
  };
  return {
    id: "builtin",
    label: "Tutor's built-in AI",
    kind: "local",
    model: installed.modelName,
    complete: async (messages, options) => (await engine()).complete(messages, options),
    stream: async (messages, options) => {
      const provider = await engine();
      return provider.stream ? provider.stream(messages, options) : provider.complete(messages, options);
    },
  };
}

async function cloudProvider(settings: AiSettings, deps: ProviderDeps): Promise<LlmProvider | null> {
  if (settings.cloudProvider === "claude-code") {
    if (!deps.claudeCode) return null;
    return createClaudeCodeProvider({ model: settings.cloudModel || DEFAULT_CLAUDE_CODE_MODEL, runner: deps.claudeCode });
  }
  if (!settings.cloudProvider || !settings.cloudModel) return null;
  const apiKey = await deps.getApiKey(settings.cloudProvider);
  if (!apiKey) return null;
  if (settings.cloudProvider === "anthropic") {
    return createAnthropicProvider({ apiKey, model: settings.cloudModel, fetch: deps.fetch });
  }
  return createOpenAiCompatibleProvider({
    id: "openai",
    label: "ChatGPT (OpenAI API)",
    kind: "cloud",
    baseUrl: "https://api.openai.com/v1",
    model: settings.cloudModel,
    apiKey,
    fetch: deps.fetch,
  });
}
