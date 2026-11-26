import { PROVIDER_NAMES, type Provider, type ProviderName } from "../types.js";
import { AnthropicProvider, DEFAULT_ANTHROPIC_MODEL } from "./anthropic.js";
import { OpenAIProvider } from "./openai.js";
import { FakeProvider } from "./fake.js";

/** Thrown for configuration problems that should end the process with a one-line message. */
export class StartupError extends Error {}

export function resolveProviderName(cli: string | undefined, env: NodeJS.ProcessEnv): ProviderName {
  const raw = (cli ?? env.MUP_AGENT_PROVIDER ?? "").trim().toLowerCase();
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
      return new AnthropicProvider(key, env.ANTHROPIC_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL);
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
