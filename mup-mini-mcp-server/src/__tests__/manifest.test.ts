import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseManifest } from "../manifest.js";

const VALID_HTML = `<!DOCTYPE html>
<html><head>
<script type="application/mup-manifest">
{
  "name": "Counter",
  "description": "A simple counter",
  "version": "1.2.3",
  "functions": [
    { "name": "setCount", "description": "Set the count", "inputSchema": { "type": "object", "properties": { "value": { "type": "number" } }, "required": ["value"] } },
    { "name": "getCount", "description": "Get the count" }
  ]
}
</script>
</head><body></body></html>`;

const MINIMAL_HTML = `<!DOCTYPE html>
<html><head>
<script type="application/mup-manifest">
{ "name": "Minimal", "functions": [] }
</script>
</head><body></body></html>`;

describe("parseManifest", () => {
  it("parses a valid manifest with all fields", () => {
    const m = parseManifest(VALID_HTML, "/tmp/counter.html");
    assert.equal(m.name, "Counter");
    assert.equal(m.description, "A simple counter");
    assert.equal(m.version, "1.2.3");
    assert.equal(m.id, "mup-counter");
    assert.equal(m.protocol, "mup/2026-03-17");
    assert.equal(m.functions.length, 2);
    assert.equal(m.functions[0].name, "setCount");
    assert.deepEqual(m.functions[0].inputSchema, {
      type: "object",
      properties: { value: { type: "number" } },
      required: ["value"],
    });
  });

  it("throws when manifest script tag is missing", () => {
    assert.throws(
      () => parseManifest("<html><body>plain</body></html>", "/tmp/bad.html"),
      /No MUP manifest/,
    );
  });

  it("throws on invalid JSON inside manifest tag", () => {
    const bad = `<script type="application/mup-manifest">{ not valid json }</script>`;
    assert.throws(() => parseManifest(bad, "/tmp/bad.html"));
  });

  it("applies defaults for missing optional fields", () => {
    const m = parseManifest(MINIMAL_HTML, "/tmp/minimal.html");
    assert.equal(m.protocol, "mup/2026-03-17");
    assert.equal(m.version, "1.0.0");
    assert.equal(m.description, "Minimal"); // falls back to name
    assert.equal(m.id, "mup-minimal");
    assert.equal(m.functions.length, 0);
  });

  it("derives ID from directory name when path is index.html", () => {
    const m = parseManifest(MINIMAL_HTML, "/mups/my-widget/index.html");
    assert.equal(m.id, "mup-my-widget");
  });

  it("uses explicit id from manifest when present", () => {
    const html = `<!DOCTYPE html><html><head>
<script type="application/mup-manifest">
{ "id": "mup-custom", "name": "Custom", "functions": [] }
</script></head><body></body></html>`;
    const m = parseManifest(html, "/tmp/anything.html");
    assert.equal(m.id, "mup-custom");
  });

  it("function gets default inputSchema when not provided", () => {
    const html = `<!DOCTYPE html><html><head>
<script type="application/mup-manifest">
{ "name": "F", "functions": [{ "name": "ping" }] }
</script></head><body></body></html>`;
    const m = parseManifest(html, "/tmp/f.html");
    assert.deepEqual(m.functions[0].inputSchema, { type: "object", properties: {} });
    assert.equal(m.functions[0].description, "ping");
  });
});

it('accepts attributes around the manifest type and uppercase HTML tags', () => {
  const manifest = parseManifest('<SCRIPT id="manifest" TYPE="application/mup-manifest" data-version="1">{"name":"Flexible"}</SCRIPT>', '/flex.html');
  assert.equal(manifest.name, 'Flexible');
});
