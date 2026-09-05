import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { MupManager } from "../manager.js";
import { WorkspaceManager } from "../workspace.js";

const SAMPLE_HTML = `<!DOCTYPE html>
<html><head>
<script type="application/mup-manifest">
{
  "name": "Test MUP",
  "description": "A test MUP",
  "functions": [],
  "multiInstance": true
}
</script>
</head><body></body></html>`;

let tmpDir: string;

describe("WorkspaceManager (folder-based)", () => {
  let mgr: MupManager;
  let ws: WorkspaceManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mup-test-"));
    // Write a sample MUP file into the temp dir
    fs.writeFileSync(path.join(tmpDir, "test.html"), SAMPLE_HTML);

    mgr = new MupManager();
    mgr.scanFile(path.join(tmpDir, "test.html"));
    ws = new WorkspaceManager(mgr, tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // ---- metadata save/restore ----

  describe("metadata save/restore", () => {
    it("saves and restores active MUPs", () => {
      mgr.activate("mup-test");
      mgr.updateState("mup-test", "count=1");
      ws.customNames["mup-test"] = "My Counter";

      // Flush saves metadata
      ws.markMetadataDirty();
      ws.flushSave();

      // Verify .mup/ directory was created
      assert.ok(fs.existsSync(path.join(tmpDir, ".mup")));
      assert.ok(fs.existsSync(path.join(tmpDir, ".mup", "workspace.json")));

      // Teardown and restore
      mgr.deactivate("mup-test");
      assert.equal(mgr.getAll().length, 0);

      const ws2 = new WorkspaceManager(mgr, tmpDir);
      const restored = ws2.restoreFromDisk();

      assert.equal(restored.length, 1);
      assert.equal(mgr.getAll().length, 1);
      assert.equal(ws2.customNames["mup-test"], "My Counter");
    });

    it("restores empty when no .mup/ exists", () => {
      const ws2 = new WorkspaceManager(mgr, tmpDir);
      const restored = ws2.restoreFromDisk();
      assert.equal(restored.length, 0);
    });

    it("saves and restores workspace name", () => {
      mgr.activate("mup-test");
      ws.name = "My Project";
      ws.markMetadataDirty();
      ws.flushSave();

      // Verify name in workspace.json
      const meta = JSON.parse(fs.readFileSync(path.join(tmpDir, ".mup", "workspace.json"), "utf-8"));
      assert.equal(meta.name, "My Project");

      // Restore and verify
      mgr.deactivate("mup-test");
      const ws2 = new WorkspaceManager(mgr, tmpDir);
      ws2.restoreFromDisk();
      assert.equal(ws2.name, "My Project");
    });

    it("omits name from metadata when empty", () => {
      mgr.activate("mup-test");
      ws.name = "";
      ws.markMetadataDirty();
      ws.flushSave();

      const meta = JSON.parse(fs.readFileSync(path.join(tmpDir, ".mup", "workspace.json"), "utf-8"));
      assert.equal(meta.name, undefined);
    });
  });

  // ---- deactivation cleanup ----

  describe("deactivation", () => {
    it("cleans up metadata on deactivation", () => {
      mgr.activate("mup-test");
      ws.customNames["mup-test"] = "Custom";
      ws.markMetadataDirty();
      ws.flushSave();

      ws.onMupDeactivated("mup-test");
      assert.equal(ws.customNames["mup-test"], undefined);
    });
  });

  // ---- multiInstance ----

  describe("multiInstance", () => {
    it("saves and restores instances", () => {
      mgr.activate("mup-test");
      mgr.activateInstance("mup-test");
      mgr.updateState("mup-test", "base");
      mgr.updateState("mup-test_2", "inst");
      ws.customNames["mup-test_2"] = "Second Panel";

      ws.markMetadataDirty();
      ws.flushSave();

      // Teardown
      mgr.deactivate("mup-test_2");
      mgr.deactivate("mup-test");
      assert.equal(mgr.getAll().length, 0);

      // Restore
      const ws2 = new WorkspaceManager(mgr, tmpDir);
      const restored = ws2.restoreFromDisk();

      assert.equal(restored.length, 2);
      const ids = mgr.getAll().map(m => m.manifest.id).sort();
      assert.deepEqual(ids, ["mup-test", "mup-test_2"]);
    });
  });

  // ---- callHistory (session-only) ----

  describe("callHistory", () => {
    it("stores call history in session", () => {
      ws.addCallHistory("mup-test", "doThing", { x: 1 }, "done");
      ws.addCallHistory("mup-test", "doThing", { x: 2 }, "done again");

      assert.equal(ws.callHistory["mup-test"].length, 2);
      assert.equal(ws.callHistory["mup-test"][0].functionName, "doThing");
    });

    it("is NOT persisted to disk", () => {
      mgr.activate("mup-test");
      ws.addCallHistory("mup-test", "fn1", {}, "result1");
      ws.markMetadataDirty();
      ws.flushSave();

      // Check workspace.json does not contain callHistory
      const meta = JSON.parse(fs.readFileSync(path.join(tmpDir, ".mup", "workspace.json"), "utf-8"));
      assert.equal(meta.callHistory, undefined);
    });
  });

  // ---- gridLayout persistence ----

  describe("gridLayout", () => {
    it("saves and restores grid layout", () => {
      mgr.activate("mup-test");
      ws.gridLayout = [{ id: "mup-test", x: 0, y: 0, w: 2, h: 2 }];
      ws.markMetadataDirty();
      ws.flushSave();

      const ws2 = new WorkspaceManager(mgr, tmpDir);
      ws2.restoreFromDisk();
      assert.equal(ws2.gridLayout.length, 1);
      assert.equal(ws2.gridLayout[0].id, "mup-test");
    });
  });

  // ---- flushSave ----

  describe("flushSave", () => {
    it("is no-op when nothing is dirty", () => {
      ws.flushSave();
      assert.ok(!fs.existsSync(path.join(tmpDir, ".mup", "workspace.json")));
    });

    it("saves metadata immediately when dirty", () => {
      mgr.activate("mup-test");
      ws.markMetadataDirty();
      ws.flushSave();

      assert.ok(fs.existsSync(path.join(tmpDir, ".mup", "workspace.json")));
      const meta = JSON.parse(fs.readFileSync(path.join(tmpDir, ".mup", "workspace.json"), "utf-8"));
      assert.deepEqual(meta.activeMups, ["mup-test"]);
      assert.equal(meta.version, 1);
    });
  });

});

it('restores metadata even when no panels were active', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mup-empty-'));
  try {
    const manager = new MupManager();
    const workspace = new WorkspaceManager(manager, dir);
    workspace.name = 'Empty workspace';
    workspace.mupsPath = '/my/panels';
    workspace.markMetadataDirty(); workspace.flushSave();
    const restored = new WorkspaceManager(manager, dir);
    assert.deepEqual(restored.restoreFromDisk(), []);
    assert.equal(restored.name, 'Empty workspace');
    assert.equal(restored.mupsPath, '/my/panels');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

it('restores old metadata without customNames and tolerates invalid activeMups', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mup-legacy-'));
  try {
    const manager = new MupManager();
    manager.scanFromHtml(SAMPLE_HTML, '/test.html');
    fs.mkdirSync(path.join(dir, '.mup'));
    const file = path.join(dir, '.mup/workspace.json');
    fs.writeFileSync(file, JSON.stringify({ activeMups: ['mup-test'] }));
    assert.equal(new WorkspaceManager(manager, dir).restoreFromDisk().length, 1);
    fs.writeFileSync(file, '{}');
    assert.deepEqual(new WorkspaceManager(manager, dir).restoreFromDisk(), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
