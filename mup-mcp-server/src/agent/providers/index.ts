import { PROVIDER_NAMES, type Provider, type ProviderName } from "../types.js";
import { ANTHROPIC_EFFORTS, AnthropicProvider, DEFAULT_ANTHROPIC_EFFORT, DEFAULT_ANTHROPIC_MODEL, type AnthropicEffort } from "./anthropic.js";
import { OpenAIProvider } from "./openai.js";
import { FakeProvider } from "./fake.js";

/** Thrown for configuration problems that should end the process with a one-line message. */
export class StartupError extends Error {}

export function resolveProviderName(cli: string | undefined, env: NodeJS.ProcessEnv): ProviderName {
  let raw = (cli ?? env.MUP_AGENT_PROVIDER ?? "").trim().toLowerCase();
  // Nothing chosen: use whichever provider has a key, so a .env holding only the keys is enough to start.
  if (!raw && env.ANTHROPIC_API_KEY?.trim()) raw = "anthropic";
  else if (!raw && env.OPENAI_API_KEY?.trim() && env.OPENAI_MODEL?.trim()) raw = "openai";
  if (!raw) throw new StartupError(`No provider selected: pass --provider ${PROVIDER_NAMES.join("|")} or set MUP_AGENT_PROVIDER.`);
  if (!(PROVIDER_NAMES as readonly string[]).includes(raw)) {
    throw new StartupError(`Unknown provider "${raw}": use one of ${PROVIDER_NAMES.join(", ")} (--provider or MUP_AGENT_PROVIDER).`);
  }
  return raw as ProviderName;
}

export function createProvider(name: ProviderName, env: NodeJS.ProcessEnv): Provider {
  switch (name) {
    case "anthropic": {
      const key = env.ANTHROPIC_API_KEY?.trim();
      if (!key) throw new StartupError("ANTHROPIC_API_KEY is not set (required for --provider anthropic).");
      const effort = env.ANTHROPIC_EFFORT?.trim().toLowerCase() || DEFAULT_ANTHROPIC_EFFORT;
      if (!(ANTHROPIC_EFFORTS as readonly string[]).includes(effort)) {
        throw new StartupError(`ANTHROPIC_EFFORT must be one of ${ANTHROPIC_EFFORTS.join(", ")} (got "${effort}").`);
      }
      return new AnthropicProvider(key, env.ANTHROPIC_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL, effort as AnthropicEffort);
    }
    case "openai": {
      const key = env.OPENAI_API_KEY?.trim();
      if (!key) throw new StartupError("OPENAI_API_KEY is not set (required for --provider openai).");
      const model = env.OPENAI_MODEL?.trim();
      if (!model) throw new StartupError("OPENAI_MODEL is not set (required for --provider openai; there is no default model).");
      return new OpenAIProvider(key, model);
    }
    case "fake":
      return new FakeProvider();
  }
}
