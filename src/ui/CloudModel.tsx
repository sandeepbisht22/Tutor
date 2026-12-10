import { useCallback, useEffect, useState } from "react";
import { CLOUD_LABELS } from "../ai/provider";
import { listAnthropicModels } from "../llm/anthropic";
import { CLAUDE_CODE_MODELS, DEFAULT_CLAUDE_CODE_MODEL } from "../llm/claudeCode";
import { chatModels } from "../llm/detect";
import { getFetch } from "../llm/http";
import { listOpenAiCompatibleModels } from "../llm/openaiCompatible";
import { claudeCodeStatus, deleteApiKey, getApiKey, setApiKey, type ClaudeCodeStatus } from "../platform";
import type { CloudProvider, KeyedCloudProvider } from "../repo/settings";
import { errorText, useApp } from "./app";

type CloudChoice = Exclude<CloudProvider, "">;

const NOT_CHAT = /embed|whisper|tts|dall|image|audio|moderation|realtime|transcribe|speech|search|sora/i;

const CHOICES: { value: CloudChoice; label: string }[] = [
  { value: "claude-code", label: "Claude, with my Claude plan (Claude Code)" },
  { value: "anthropic", label: "Claude, with an API key" },
  { value: "openai", label: "ChatGPT, with an API key" },
];

/** A model in the cloud: Claude through the user's Claude plan, or Claude or ChatGPT with an API key. */
export function CloudModel() {
  const { settings, setSetting, resetProvider } = useApp();
  const [choice, setChoice] = useState<CloudChoice>(settings.cloudProvider || "claude-code");
  const connected = settings.cloudProvider;

  const disconnect = async () => {
    if (connected === "anthropic" || connected === "openai") await deleteApiKey(connected);
    await setSetting("cloudProvider", "");
    await setSetting("cloudModel", "");
    resetProvider();
  };

  if (connected) {
    return (
      <div className="panel">
        <h3>In the cloud</h3>
        {connected === "claude-code" ? <ClaudeCodeConnected /> : <KeyConnected provider={connected} />}
        <button className="btn" onClick={() => void disconnect()}>
          {connected === "claude-code" ? "Disconnect" : "Disconnect and delete the key"}
        </button>
      </div>
    );
  }

  return (
    <div className="panel">
      <h3>In the cloud</h3>
      <label className="field-row">
        Use
        <select value={choice} onChange={(event) => setChoice(event.target.value as CloudChoice)}>
          {CHOICES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {choice === "claude-code" ? <ClaudeCodeConnect /> : <KeyConnect provider={choice} />}
    </div>
  );
}

// ---------- Claude through Claude Code ----------

function ClaudeCodeConnect() {
  const { setSetting, resetProvider } = useApp();
  const [status, setStatus] = useState<ClaudeCodeStatus | null | "looking">("looking");

  const look = useCallback(async () => {
    setStatus("looking");
    setStatus(await claudeCodeStatus());
  }, []);
  useEffect(() => void look(), [look]);

  const connect = async () => {
    await setSetting("cloudModel", DEFAULT_CLAUDE_CODE_MODEL);
    await setSetting("cloudProvider", "claude-code");
    resetProvider();
  };

  return (
    <>
      <p className="muted">
        Use the Claude Pro or Max plan you already have, with no API key. Tutor asks Claude through the Claude Code program on
        this computer, which is signed in to your Claude account. It counts toward your plan's usage limits. Text from your
        notes and your chat is sent to Anthropic when Claude is used.
      </p>
      {status === "looking" ? (
        <p>Looking for Claude Code…</p>
      ) : status === null ? (
        <p className="muted">Claude Code can only be used from the desktop app.</p>
      ) : status.found ? (
        <div className="row">
          <span>
            <strong>Found Claude Code{status.version ? ` ${status.version}` : ""}.</strong>
          </span>
          <button className="btn-primary" onClick={() => void connect()}>
            Connect
          </button>
        </div>
      ) : (
        <>
          <p>
            <strong>Claude Code is not installed</strong>, or Tutor cannot find it. Install it from claude.com/claude-code,
            then open a terminal, run <code>claude</code> once and sign in with your Claude account.
          </p>
          <button className="btn" onClick={() => void look()}>
            Look again
          </button>
        </>
      )}
    </>
  );
}

function ClaudeCodeConnected() {
  const { settings, setSetting } = useApp();
  const known = CLAUDE_CODE_MODELS.some((model) => model.id === settings.cloudModel);
  return (
    <>
      <p>
        <strong>Connected to {CLOUD_LABELS["claude-code"]}.</strong> Tutor uses the Claude account Claude Code is signed in
        to, so your Claude plan covers it. When Claude is used, your note and the chat, the paragraph being worked on, or your
        typed answer is sent to Anthropic. Use "Test the AI model" below to check that Claude Code is signed in.
      </p>
      <label className="field-row">
        Model
        <select value={settings.cloudModel} onChange={(event) => void setSetting("cloudModel", event.target.value)}>
          {!known && settings.cloudModel && <option value={settings.cloudModel}>{settings.cloudModel}</option>}
          {CLAUDE_CODE_MODELS.map((model) => (
            <option key={model.id} value={model.id}>
              {model.label}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

// ---------- Claude or ChatGPT with an API key ----------

async function loadModels(provider: KeyedCloudProvider, apiKey: string): Promise<string[]> {
  const fetch = await getFetch();
  if (provider === "anthropic") return listAnthropicModels(apiKey, fetch);
  const models = await listOpenAiCompatibleModels("https://api.openai.com/v1", fetch, { apiKey });
  return chatModels(models).filter((name) => !NOT_CHAT.test(name));
}

function KeyConnected({ provider }: { provider: KeyedCloudProvider }) {
  const { settings, setSetting } = useApp();
  const [models, setModels] = useState<string[]>([]);

  // fetch the model list for the picker
  useEffect(() => {
    let active = true;
    void getApiKey(provider)
      .then((stored) => (stored ? loadModels(provider, stored) : []))
      .then((list) => active && setModels(list))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [provider]);

  return (
    <>
      <p>
        <strong>Connected to {CLOUD_LABELS[provider]}.</strong> When the cloud model is used, your note and the chat, the
        paragraph being worked on, or your typed answer is sent to that company.
      </p>
      <label className="field-row">
        Model
        <select value={settings.cloudModel} onChange={(event) => void setSetting("cloudModel", event.target.value)}>
          {[...new Set([settings.cloudModel, ...models])].filter(Boolean).map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

function KeyConnect({ provider }: { provider: KeyedCloudProvider }) {
  const { setSetting } = useApp();
  const [key, setKey] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });

  const connect = async () => {
    setState({ busy: true, error: null });
    try {
      const list = await loadModels(provider, key.trim()); // also proves the key works
      if (list.length === 0) throw new Error("That key works, but no usable model was found on the account.");
      await setApiKey(provider, key.trim());
      await setSetting("cloudModel", list[0]);
      await setSetting("cloudProvider", provider);
      setKey("");
      setState({ busy: false, error: null });
    } catch (problem) {
      setState({ busy: false, error: `Could not connect: ${errorText(problem)}` });
    }
  };

  return (
    <>
      <p className="muted">
        An API key is a separate, pay-per-use account with {provider === "anthropic" ? "Anthropic" : "OpenAI"}; it is not
        included in a Claude or ChatGPT subscription. The key is kept in your system's password store. Text from your notes
        and your chat is sent to the provider when the cloud model is used.
      </p>
      <div className="row">
        <input
          className="text-input"
          type="password"
          aria-label="API key"
          placeholder="Paste your API key"
          autoComplete="off"
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
        <button className="btn-primary" disabled={key.trim() === "" || state.busy} onClick={() => void connect()}>
          {state.busy ? "Connecting…" : "Connect"}
        </button>
      </div>
      {state.error && <p className="form-error">{state.error}</p>}
    </>
  );
}
