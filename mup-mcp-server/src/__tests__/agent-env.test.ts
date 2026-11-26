import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseEnv, loadEnvFiles, defaultEnvFiles } from "../agent/env.js";
import { parseAgentArgs } from "../agent/main.js";
import { splitForSpeech } from "../agent/speech.js";

describe("parseEnv", () => {
  it("parses KEY=VALUE, export, comments, quotes and CRLF", () => {
    const parsed = parseEnv([
      "# comment",
      "",
      "A=1",
      "export B = two words  # trailing comment",
      'C="quoted # not a comment\\nnext"',
      "D='single # literal \\n'",
      "E=",
      "F=a#b",
      "not a pair",
      "1BAD=x",
      "G=last",
    ].join("\r\n"));
    assert.deepEqual(parsed, { A: "1", B: "two words", C: "quoted # not a comment\nnext", D: "single # literal \\n", E: "", F: "a#b", G: "last" });
  });

  it("tolerates a BOM and keeps the first '=' as the separator", () => {
    assert.deepEqual(parseEnv("﻿KEY=a=b"), { KEY: "a=b" });
  });
});

describe("loadEnvFiles", () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "mup-env-")); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it("sets missing variables, never overrides existing ones (even empty), and earlier files win", () => {
    const first = path.join(dir, "first.env");
    const second = path.join(dir, "second.env");
    fs.writeFileSync(first, "KEEP=from-file\nNEW=first\nEMPTY=from-file\n");
    fs.writeFileSync(second, "NEW=second\nONLY_SECOND=yes\n");
    const env: NodeJS.ProcessEnv = { KEEP: "from-env", EMPTY: "" };
    const result = loadEnvFiles([first, path.join(dir, "missing.env"), second], env);
    assert.equal(env.KEEP, "from-env");
    assert.equal(env.EMPTY, "");
    assert.equal(env.NEW, "first");
    assert.equal(env.ONLY_SECOND, "yes");
    assert.deepEqual(result.files, [first, second]);
    assert.deepEqual(result.applied.sort(), ["NEW", "ONLY_SECOND"]);
  });

  it("skips directories and unreadable paths", () => {
    const env: NodeJS.ProcessEnv = {};
    assert.deepEqual(loadEnvFiles([dir, path.join(dir, "nope")], env), { files: [], applied: [] });
  });

  it("looks in the cwd first, then the repo root", () => {
    assert.deepEqual(defaultEnvFiles("/work", "/repo"), [path.join("/work", ".env"), path.join("/repo", ".env")]);
    assert.deepEqual(defaultEnvFiles("/repo", "/repo"), [path.join("/repo", ".env")]);
  });
});

describe("parseAgentArgs", () => {
  it("parses the CLI, with repeatable --mups-dir", () => {
    const c = parseAgentArgs(["--mups-dir", "a", "--mups-dir", "b", "--port", "4000", "--provider", "fake", "--no-open", "--no-env-file"]);
    assert.deepEqual(c.mupsDirs, [path.resolve("a"), path.resolve("b")]);
    assert.equal(c.port, 4000);
    assert.equal(c.provider, "fake");
    assert.equal(c.noOpen, true);
    assert.equal(c.noEnvFile, true);
    assert.equal(parseAgentArgs([]).port, 3200);
  });

  it("rejects bad input with a one-line message", () => {
    assert.throws(() => parseAgentArgs(["--port", "x"]), /--port/);
    assert.throws(() => parseAgentArgs(["--provider"]), /requires a value/);
    assert.throws(() => parseAgentArgs(["--wat"]), /Unknown argument/);
  });
});

describe("splitForSpeech", () => {
  it("keeps chunks short and splits on sentence ends", () => {
    const chunks = splitForSpeech("第一句。第二句!Third one. Fourth one?", 12);
    assert.ok(chunks.length >= 3);
    for (const c of chunks) assert.ok(c.length <= 12, c);
    assert.equal(splitForSpeech("x".repeat(300), 100).length, 3);
    assert.deepEqual(splitForSpeech("   "), []);
  });
});
