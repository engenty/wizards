import { afterAll, describe, expect, it } from "vitest";
import { AgentPages, installedChrome } from "./index.js";

// A real Chrome: these run where one is installed (a Mac with Chrome) and are skipped elsewhere.
describe.skipIf(!installedChrome())("AgentPages", () => {
  const pages = new AgentPages();

  afterAll(async () => {
    await pages.close();
  });

  it("offers no tool that runs the model's JavaScript", () => {
    expect(pages.tools().map((t) => t.name)).not.toContain("browser_evaluate");
  });
});
