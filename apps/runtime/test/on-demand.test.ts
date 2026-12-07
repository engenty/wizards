import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("onDemand", () => {
  it("is the only way the runtime loads them: no static import names one", async () => {
    const { ON_DEMAND } = await import("../src/on-demand");
    const src = join(__dirname, "..", "src");
    const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) =>
      /\.tsx?$/.test(f),
    );
    const found: string[] = [];
    for (const file of files) {
      const text = readFileSync(join(src, file), "utf8");
      for (const name of Object.keys(ON_DEMAND)) {
        const value = new RegExp(`^(?:import|export)(?! type)[^;]*from "${name}"`, "m");
        if (value.test(text)) {
          found.push(`${file}: ${name}`);
        }
      }
    }
    expect(found).toEqual([]);
  });
});
