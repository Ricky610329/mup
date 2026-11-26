import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { coerceJsonArgs, validateArgs } from "../agent/tools.js";

describe("coerceJsonArgs: list and object arguments sent as JSON text", () => {
  const schema = {
    type: "object",
    properties: {
      noteIds: { anyOf: [{ type: "array", items: { type: "string" } }, { type: "string" }] },
      tracks: { type: "object" },
      pixels: { type: "array" },
      text: { type: "string" },
      untyped: {},
    },
  };

  it("parses a stringified array where the schema allows an array (the case a model actually sent)", () => {
    const out = coerceJsonArgs(schema, { noteIds: '["n1", "n2", "n3"]', label: "A" });
    assert.deepEqual(out.noteIds, ["n1", "n2", "n3"]);
    assert.equal(out.label, "A");
  });

  it("parses stringified objects and arrays for plainly typed fields, so validation then passes", () => {
    const out = coerceJsonArgs(schema, { tracks: '{"kick":"x..."}', pixels: " [1,2] " });
    assert.deepEqual(out.tracks, { kick: "x..." });
    assert.deepEqual(out.pixels, [1, 2]);
    assert.equal(validateArgs(schema, out), null);
  });

  it("leaves strings alone where the field is a string, has no declared type, or is not valid JSON", () => {
    const args = { text: '["looks like json"]', untyped: "[1,2]", noteIds: "n1, n2", pixels: "[not json" };
    const out = coerceJsonArgs(schema, args);
    assert.equal(out, args, "nothing changed, same object");
  });

  it("does not turn an array into an object or the other way round, and does not modify its input", () => {
    const args = { tracks: "[1,2]", pixels: '{"a":1}', noteIds: '["n1"]' };
    const out = coerceJsonArgs(schema, args);
    assert.equal(out.tracks, "[1,2]");
    assert.equal(out.pixels, '{"a":1}');
    assert.deepEqual(out.noteIds, ["n1"]);
    assert.equal(args.noteIds, '["n1"]');
  });

  it("copes with a missing schema", () => {
    const args = { a: "[1]" };
    assert.equal(coerceJsonArgs(undefined, args), args);
  });
});
