import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveProviderName, StartupError } from "../agent/providers/index.js";

describe("provider selection without an explicit choice", () => {
  it("uses anthropic when only its key is present", () => {
    assert.equal(resolveProviderName(undefined, { ANTHROPIC_API_KEY: "k" }), "anthropic");
  });

  it("prefers anthropic when both keys are present, so an OpenAI key kept for voice does not change the chat model", () => {
    assert.equal(resolveProviderName(undefined, { ANTHROPIC_API_KEY: "k", OPENAI_API_KEY: "o", OPENAI_MODEL: "m" }), "anthropic");
  });

  it("uses openai only when it has both a key and a model", () => {
    assert.equal(resolveProviderName(undefined, { OPENAI_API_KEY: "o", OPENAI_MODEL: "m" }), "openai");
    assert.throws(() => resolveProviderName(undefined, { OPENAI_API_KEY: "o" }), StartupError);
  });

  it("an explicit choice always wins, and no keys at all is still an error", () => {
    assert.equal(resolveProviderName("fake", { ANTHROPIC_API_KEY: "k" }), "fake");
    assert.equal(resolveProviderName(undefined, { MUP_AGENT_PROVIDER: "fake", ANTHROPIC_API_KEY: "k" }), "fake");
    assert.throws(() => resolveProviderName(undefined, {}), (e: unknown) => e instanceof StartupError && /No provider selected/.test(e.message));
    assert.throws(() => resolveProviderName(undefined, { ANTHROPIC_API_KEY: "  " }), StartupError);
  });
});
