import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Message } from "../agent/types.js";
import {
  anthropicRequestOptions, supportsServerFallback, supportsThinkingBinding, toAnthropicMessages,
  SERVER_FALLBACK_BETA, THINKING_BINDING_BETA, DEFAULT_ANTHROPIC_EFFORT,
} from "../agent/providers/anthropic.js";
import { toOpenAIInput } from "../agent/providers/openai.js";
import { AnthropicProvider } from "../agent/providers/anthropic.js";
import { createProvider, StartupError } from "../agent/providers/index.js";
import { estimateTokens } from "../agent/agent.js";

describe("anthropicRequestOptions", () => {
  it("Haiku 5.5: adaptive thinking, explicit effort, thinking binding, and no server-side fallback", () => {
    const o = anthropicRequestOptions("claude-haiku-5-5", "high");
    assert.deepEqual(o.thinking, { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } });
    assert.deepEqual(o.output_config, { effort: "high" });
    assert.equal(o.fallbacks, undefined);
    assert.deepEqual(o.betas, [THINKING_BINDING_BETA]);
  });

  it("Opus 5.5 and Sonnet 5.5 also get the server-side fallback", () => {
    for (const m of ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2"]) {
      const o = anthropicRequestOptions(m, "medium");
      assert.equal(o.fallbacks, "default", m);
      assert.deepEqual(o.betas, [THINKING_BINDING_BETA, SERVER_FALLBACK_BETA], m);
      assert.deepEqual(o.output_config, { effort: "medium" }, m);
    }
  });

  it("Opus 5 has the fallback but no thinking binding", () => {
    const o = anthropicRequestOptions("claude-opus-5", "high");
    assert.deepEqual(o.thinking, { type: "adaptive" });
    assert.equal(o.fallbacks, "default");
    assert.deepEqual(o.betas, [SERVER_FALLBACK_BETA]);
  });

  it("older adaptive models get plain adaptive thinking, an effort they accept, and no beta header", () => {
    const o = anthropicRequestOptions("claude-sonnet-4-6", "xhigh");
    assert.deepEqual(o.thinking, { type: "adaptive" });
    assert.deepEqual(o.output_config, { effort: "high" });
    assert.equal(o.fallbacks, undefined);
    assert.equal(o.betas, undefined);
    assert.deepEqual(anthropicRequestOptions("claude-opus-4-8", "xhigh").output_config, { effort: "xhigh" });
  });

  it("models without adaptive thinking get no extra options", () => {
    assert.deepEqual(anthropicRequestOptions("claude-haiku-4-5", "high"), {});
  });

  it("capability predicates match exact model ids only", () => {
    assert.equal(supportsThinkingBinding("claude-haiku-5-5"), true);
    assert.equal(supportsThinkingBinding("claude-opus-5"), false);
    assert.equal(supportsServerFallback("claude-haiku-5-5"), false);
    assert.equal(supportsServerFallback("claude-opus-5"), true);
    assert.equal(supportsServerFallback("claude-opus-5-5"), true);
  });
});

describe("effort configuration", () => {
  it("defaults to high and reads ANTHROPIC_EFFORT", () => {
    assert.equal(DEFAULT_ANTHROPIC_EFFORT, "high");
    assert.equal((createProvider("anthropic", { ANTHROPIC_API_KEY: "k" }) as AnthropicProvider).effort, "high");
    assert.equal((createProvider("anthropic", { ANTHROPIC_API_KEY: "k", ANTHROPIC_EFFORT: " Low " }) as AnthropicProvider).effort, "low");
  });

  it("rejects an unknown effort with a message naming the variable", () => {
    assert.throws(() => createProvider("anthropic", { ANTHROPIC_API_KEY: "k", ANTHROPIC_EFFORT: "extreme" }),
      (e: unknown) => e instanceof StartupError && /ANTHROPIC_EFFORT/.test(e.message));
  });
});

describe("panel-activity note placement", () => {
  const conversation: Message[] = [
    { role: "user", text: "go" },
    { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "p__f", args: {} }] },
    { role: "tool", results: [{ callId: "c1", name: "p__f", isError: false, content: [{ type: "text", text: "done" }] }], note: "[Panel activity since your last step]\n[Board] move: user moved piece" },
  ];

  it("Anthropic: the note is a text block after the tool_result, not inside it", () => {
    const out = toAnthropicMessages(conversation) as unknown as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    const last = out[out.length - 1];
    assert.equal(last.role, "user");
    assert.equal(last.content.length, 2);
    assert.equal(last.content[0].type, "tool_result");
    assert.deepEqual(last.content[0].content, [{ type: "text", text: "done" }]);
    assert.equal(last.content[1].type, "text");
    assert.match(String(last.content[1].text), /user moved piece/);
  });

  it("OpenAI: the note is a separate user message after the function output", () => {
    const out = toOpenAIInput(conversation) as unknown as Array<Record<string, unknown>>;
    const outputIndex = out.findIndex((i) => i.type === "function_call_output");
    assert.equal(out[outputIndex].output, "done");
    assert.deepEqual(out[outputIndex + 1], { role: "user", content: conversation[2].role === "tool" ? conversation[2].note : "" });
  });

  it("no note means no extra block", () => {
    const plain: Message[] = [conversation[0], conversation[1], { role: "tool", results: [{ callId: "c1", name: "p__f", isError: false, content: [{ type: "text", text: "done" }] }] }];
    const a = toAnthropicMessages(plain) as unknown as Array<{ content: unknown[] }>;
    assert.equal(a[a.length - 1].content.length, 1);
    const o = toOpenAIInput(plain) as unknown as Array<Record<string, unknown>>;
    assert.equal(o[o.length - 1].type, "function_call_output");
  });

  it("the note counts toward the context estimate", () => {
    const withNote = estimateTokens(conversation);
    const tool = conversation[2];
    assert.equal(tool.role, "tool");
    const without = estimateTokens([conversation[0], conversation[1], { role: "tool", results: tool.role === "tool" ? tool.results : [] }]);
    assert.ok(withNote > without);
  });
});
