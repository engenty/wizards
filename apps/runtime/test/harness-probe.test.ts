import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "wizards-harness-probe-"));
process.env.APP_URL = "http://localhost:5181";

describe("an AI client on this machine", () => {
  it("says a file that ran out of time was killed, as the probe reads it", async () => {
    const { runFile } = await import("../src/cli/exec");
    await expect(
      runFile(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], { timeout: 100 }),
    ).rejects.toMatchObject({ killed: true, signal: "SIGTERM" });
  });
});
