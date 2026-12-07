import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { exportData, importData } from "./backup.ts";
import { type TestHome, testHome, textOf } from "./test/fakes.ts";

const PASSPHRASE = "correct horse battery staple";

describe("the export of a home", () => {
  let t: TestHome;
  const work = mkdtempSync(join(tmpdir(), "wizards-bot-backup-test-"));
  const file = join(work, "home.export");

  before(async () => {
    t = await testHome("Ada");
    t.home.secrets.set("gateway.openrouter", "sk-or-secret-key");
    t.model.script.push({ text: "Noted." });
    await t.say("Remember the blue door.");
  });
  after(() => t.stop());

  test("is made while the home runs and shows nothing of it", async () => {
    await exportData(t.home.config.dataDir, file, PASSPHRASE);
    const bytes = readFileSync(file);
    assert.equal(bytes.subarray(0, 4).toString(), "WBX1");
    for (const plain of ["blue door", "sk-or-secret-key", "SQLite format"])
      assert.ok(!bytes.includes(plain), `the export shows "${plain}"`);
  });

  test("brings the same home back in another folder", async () => {
    const dataDir = join(work, "back");
    await importData(file, dataDir, PASSPHRASE);
    const back = await testHome("Ada", undefined, { dataDir });
    try {
      assert.equal(back.home.identity.publicKey, t.home.identity.publicKey);
      assert.equal(back.home.secrets.get("gateway.openrouter"), "sk-or-secret-key");
      const said = back.home.store
        .messages(back.home.store.mainAgent().conversationId, { limit: 10 })
        .messages.map(textOf);
      assert.ok(said.includes("Remember the blue door."));
      assert.ok(said.includes("Noted."));
    } finally {
      back.stop();
    }
  });
});
