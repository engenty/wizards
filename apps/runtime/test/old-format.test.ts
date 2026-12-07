import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "wizards-old-format-"));
process.env.LOCAL_ACCESS_KEY = "test-key";
process.env.MARKETPLACE_URL = "off";

const { migrateControlDb, withTenant } = await import("../src/db/client.js");
const wizards = await import("../src/services/wizards.js");
const files = await import("../src/services/files.js");

/**
 * Version 0.3.0 is the format (docs/plans/kernel.md). A wizard in version 0.2.0 loads only where
 * the switch `version020` is on; off, it is not listed, opened, saved or run.
 */

/** The switch as the `.features` file says it; the file has the last word. */
const version020 = async (on: boolean) => {
  writeFileSync(process.env.FEATURES_FILE as string, on ? "version020=on\n" : "");
  // The file is read again when it changed; a new modification time tells it.
  await new Promise((r) => setTimeout(r, 20));
};

beforeAll(() => migrateControlDb());

describe("with the switch for version 0.2.0 off", () => {
  it("starts a new wizard in version 0.3.0, with its first step file", async () => {
    await version020(false);
    await withTenant("of1", async () => {
      const { id } = await wizards.createWizard("u", { lang: "en" });
      const w = await wizards.ownedWizard("u", id);
      expect(w.draft.kernel?.version).toBe("0.3.0");
      expect(w.draft.kernel?.start).toBe("start");
      expect((await files.draftFiles(id)).map((f) => f.path)).toContain("steps/start.ts");
    });
  });
});
