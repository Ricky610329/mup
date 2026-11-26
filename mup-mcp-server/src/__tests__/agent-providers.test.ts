import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Message, ToolDef } from "../agent/types.js";
import {
  toAnthropicTools, toAnthropicMessages, fromAnthropicMessage, mapAnthropicStopReason, supportsAdaptiveThinking,
  toAnthropicToolResultContent, DEFAULT_ANTHROPIC_MODEL,
} from "../agent/providers/anthropic.js";
import { toOpenAITools, toOpenAIInput, toOpenAIToolOutput, fromOpenAIResponse } from "../agent/providers/openai.js";
import { FakeProvider } from "../agent/providers/fake.js";
import { createProvider, resolveProviderName, StartupError } from "../agent/providers/index.js";

const tools: ToolDef[] = [
  { name: "open_panel", description: "open", inputSchema: { type: "object", properties: { panelId: { type: "string" } }, required: ["panelId"] } },
];

const conversation: Message[] = [
  { role: "user", text: "hi" },
  { role: "assistant", text: "opening", toolCalls: [{ id: "c1", name: "open_panel", args: { panelId: "mup-x" } }] },
  { role: "tool", results: [{ callId: "c1", name: "open_panel", isError: false, content: [{ type: "text", text: "done" }, { type: "image", mimeType: "image/png", data: "AAAA" }] }] },
  { role: "assistant", text: "", toolCalls: [{ id: "c2", name: "open_panel", args: {} }] },
  { role: "tool", results: [{ callId: "c2", name: "open_panel", isError: true, content: [{ type: "text", text: "bad" }] }] },
];

describe("anthropic adapter (pure conversion)", () => {
  it("default model is claude-haiku-5-5", () => {
    assert.equal(DEFAULT_ANTHROPIC_MODEL, "claude-haiku-5-5");
  });

  it("converts tool definitions to input_schema form", () => {
    assert.deepEqual(toAnthropicTools(tools), [{ name: "open_panel", description: "open", input_schema: { type: "object", properties: { panelId: { type: "string" } }, required: ["panelId"] } }]);
  });

  it("converts messages: tool_use/tool_result pairing, images, is_error", () => {
    const out = toAnthropicMessages(conversation);
    assert.equal(out.length, 5);
    assert.deepEqual(out[0], { role: "user", content: "hi" });
    assert.deepEqual(out[1].content, [
      { type: "text", text: "opening" },
      { type: "tool_use", id: "c1", name: "open_panel", input: { panelId: "mup-x" } },
    ]);
    assert.equal(out[2].role, "user");
    assert.deepEqual(out[2].content, [{
      type: "tool_result", tool_use_id: "c1",
      content: [{ type: "text", text: "done" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }],
    }]);
    assert.deepEqual(out[3].content, [{ type: "tool_use", id: "c2", name: "open_panel", input: {} }]); // empty text is omitted
    assert.deepEqual(out[4].content, [{ type: "tool_result", tool_use_id: "c2", content: [{ type: "text", text: "bad" }], is_error: true }]);
  });

  it("replays the raw assistant content verbatim (signed thinking blocks)", () => {
    const raw = [{ type: "thinking", thinking: "", signature: "sig" }, { type: "text", text: "hello" }];
    const out = toAnthropicMessages([{ role: "user", text: "q" }, { role: "assistant", text: "hello", toolCalls: [], raw }]);
    assert.equal(out[1].content, raw);
  });

  it("replaces images of unsupported types by a note and never emits an empty tool_result", () => {
    assert.deepEqual(toAnthropicToolResultContent([{ type: "image", mimeType: "image/bmp", data: "x" }]), [{ type: "text", text: "[image of unsupported type image/bmp omitted]" }]);
    assert.deepEqual(toAnthropicToolResultContent([]), [{ type: "text", text: "(no output)" }]);
  });

  it("parses responses into text, tool calls and stop reasons", () => {
    const r = fromAnthropicMessage({
      stop_reason: "tool_use",
      content: [
        { type: "thinking", thinking: "", signature: "s" },
        { type: "text", text: "Opening." },
        { type: "tool_use", id: "tu1", name: "open_panel", input: { panelId: "mup-x" } },
      ],
    } as never);
    assert.equal(r.text, "Opening.");
    assert.deepEqual(r.toolCalls, [{ id: "tu1", name: "open_panel", args: { panelId: "mup-x" } }]);
    assert.equal(r.stopReason, "tool_use");
    assert.equal((r.raw as unknown[]).length, 3);
    assert.equal(mapAnthropicStopReason("end_turn"), "end");
    assert.equal(mapAnthropicStopReason("max_tokens"), "max_tokens");
    assert.equal(mapAnthropicStopReason("refusal"), "refusal");
    assert.equal(mapAnthropicStopReason("pause_turn"), "other");
  });

  it("only sends adaptive thinking to models that accept it", () => {
    for (const m of ["claude-opus-5-5", "claude-opus-4-8", "claude-sonnet-5-5", "claude-sonnet-4-6", "claude-haiku-5-5", "claude-fable-5-2"]) assert.equal(supportsAdaptiveThinking(m), true, m);
    for (const m of ["claude-haiku-4-5", "claude-sonnet-4-5", "claude-opus-4-5"]) assert.equal(supportsAdaptiveThinking(m), false, m);
  });
});

describe("openai adapter (pure conversion)", () => {
  it("converts tool definitions to non-strict function tools", () => {
    assert.deepEqual(toOpenAITools(tools), [{
      type: "function", name: "open_panel", description: "open", strict: false,
      parameters: { type: "object", properties: { panelId: { type: "string" } }, required: ["panelId"] },
    }]);
  });

  it("converts messages to Responses input items", () => {
    const out = toOpenAIInput(conversation) as unknown as Array<Record<string, unknown>>;
    assert.deepEqual(out[0], { role: "user", content: "hi" });
    assert.deepEqual(out[1], { role: "assistant", content: "opening" });
    assert.deepEqual(out[2], { type: "function_call", call_id: "c1", name: "open_panel", arguments: '{"panelId":"mup-x"}' });
    assert.deepEqual(out[3], { type: "function_call_output", call_id: "c1", output: [
      { type: "input_text", text: "done" },
      { type: "input_image", image_url: "data:image/png;base64,AAAA", detail: "auto" },
    ] });
    assert.deepEqual(out[4], { type: "function_call", call_id: "c2", name: "open_panel", arguments: "{}" });
    assert.deepEqual(out[5], { type: "function_call_output", call_id: "c2", output: "Error: bad" });
  });

  it("replays raw output items (reasoning + function calls) instead of rebuilding them", () => {
    const raw = [
      { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "enc" },
      { type: "function_call", id: "fc_1", call_id: "c9", name: "open_panel", arguments: "{}", status: "completed" },
    ];
    const out = toOpenAIInput([{ role: "user", text: "q" }, { role: "assistant", text: "", toolCalls: [], raw }]) as unknown as Array<Record<string, unknown>>;
    assert.equal(out[1].type, "reasoning");
    assert.equal(out[2].type, "function_call");
    assert.equal(out[2].call_id, "c9");
  });

  it("formats tool output as text with an error prefix, and as a list when images are present", () => {
    assert.equal(toOpenAIToolOutput([{ type: "text", text: "x" }], false), "x");
    assert.equal(toOpenAIToolOutput([], true), "Error: (no output)");
    const list = toOpenAIToolOutput([{ type: "image", mimeType: "image/jpeg", data: "QQ==" }, { type: "text", text: "cap" }], true) as unknown[];
    assert.deepEqual(list, [
      { type: "input_image", image_url: "data:image/jpeg;base64,QQ==", detail: "auto" },
      { type: "input_text", text: "Error: cap" },
    ]);
  });

  it("parses responses: text, function calls (bad JSON becomes argsError), stop reasons", () => {
    const r = fromOpenAIResponse({
      status: "completed",
      output: [
        { type: "reasoning", id: "rs", summary: [] },
        { type: "message", content: [{ type: "output_text", text: "Working." }] },
        { type: "function_call", call_id: "c1", name: "open_panel", arguments: '{"panelId":"mup-x"}' },
        { type: "function_call", call_id: "c2", name: "open_panel", arguments: "{oops" },
      ],
    });
    assert.equal(r.text, "Working.");
    assert.equal(r.stopReason, "tool_use");
    assert.deepEqual(r.toolCalls[0], { id: "c1", name: "open_panel", args: { panelId: "mup-x" } });
    assert.equal(r.toolCalls[1].id, "c2");
    assert.match(r.toolCalls[1].argsError!, /invalid JSON/);
    assert.equal(fromOpenAIResponse({ output: [{ type: "message", content: [{ type: "output_text", text: "done" }] }] }).stopReason, "end");
    assert.equal(fromOpenAIResponse({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] }).stopReason, "max_tokens");
    assert.equal(fromOpenAIResponse({ status: "incomplete", incomplete_details: { reason: "content_filter" }, output: [] }).stopReason, "refusal");
    assert.equal(fromOpenAIResponse({ output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }] }).stopReason, "refusal");
  });
});

describe("provider selection and startup errors", () => {
  it("CLI wins over MUP_AGENT_PROVIDER; unknown or missing provider is a clear error", () => {
    assert.equal(resolveProviderName("fake", { MUP_AGENT_PROVIDER: "openai" }), "fake");
    assert.equal(resolveProviderName(undefined, { MUP_AGENT_PROVIDER: "OpenAI" }), "openai");
    assert.throws(() => resolveProviderName(undefined, {}), (e: Error) => e instanceof StartupError && /MUP_AGENT_PROVIDER/.test(e.message));
    assert.throws(() => resolveProviderName("gemini", {}), /Unknown provider "gemini"/);
  });

  it("names the missing variable and never needs keys for the fake provider", () => {
    assert.throws(() => createProvider("anthropic", {}), /ANTHROPIC_API_KEY/);
    assert.throws(() => createProvider("openai", { OPENAI_API_KEY: "k" }), /OPENAI_MODEL/);
    assert.throws(() => createProvider("openai", { OPENAI_MODEL: "m" }), /OPENAI_API_KEY/);
    assert.equal(createProvider("fake", {}).name, "fake");
    const a = createProvider("anthropic", { ANTHROPIC_API_KEY: "k" });
    assert.equal(a.model, "claude-haiku-5-5");
    assert.equal(createProvider("anthropic", { ANTHROPIC_API_KEY: "k", ANTHROPIC_MODEL: "claude-sonnet-5-5" }).model, "claude-sonnet-5-5");
    assert.equal(createProvider("openai", { OPENAI_API_KEY: "k", OPENAI_MODEL: "some-model" }).model, "some-model");
    assert.ok(new FakeProvider());
  });
});
