import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { watchTarget } from "../watcher.js";

let tmpDir: string;

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("watchTarget", () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mup-mini-watch-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("fires callback when a single file is modified", async () => {
    const file = path.join(tmpDir, "panel.html");
    fs.writeFileSync(file, "<html>v1</html>");

    let calls = 0;
    const stop = watchTarget(file, () => {
      calls++;
    });

    await wait(50);
    fs.writeFileSync(file, "<html>v2</html>");
    await wait(150);

    stop();
    assert.ok(calls >= 1, `Expected callback to fire at least once, got ${calls}`);
  });

  it("fires callback when an .html file in a watched directory changes", async () => {
    const file = path.join(tmpDir, "index.html");
    fs.writeFileSync(file, "<html>v1</html>");

    let calls = 0;
    const stop = watchTarget(tmpDir, () => {
      calls++;
    });

    await wait(50);
    fs.writeFileSync(file, "<html>v2</html>");
    await wait(150);

    stop();
    assert.ok(calls >= 1, `Expected callback to fire, got ${calls}`);
  });

  it("ignores files with non-html/js/css extensions in a watched directory", async () => {
    const file = path.join(tmpDir, "data.txt");
    fs.writeFileSync(file, "v1");

    let calls = 0;
    const stop = watchTarget(tmpDir, () => {
      calls++;
    });

    await wait(50);
    fs.writeFileSync(file, "v2");
    await wait(150);

    stop();
    assert.equal(calls, 0);
  });

  it("returns a stop function that cancels further callbacks", async () => {
    const file = path.join(tmpDir, "panel.html");
    fs.writeFileSync(file, "<html>v1</html>");

    let calls = 0;
    const stop = watchTarget(file, () => {
      calls++;
    });

    stop();
    await wait(50);
    fs.writeFileSync(file, "<html>v2</html>");
    await wait(150);

    assert.equal(calls, 0);
  });
});
