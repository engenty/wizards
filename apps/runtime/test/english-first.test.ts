import { slotText, wizardLang, type WizardDefinition } from "@engenty/wizards-shared/definition";
import { describe, expect, it } from "vitest";

describe("English first", () => {
  it("takes a wizard that is not clearly German for English", () => {
    const wizard = (title: string): WizardDefinition =>
      ({ version: 1, title, description: "", steps: [] }) as unknown as WizardDefinition;
    expect(wizardLang(wizard(""))).toBe("en");
    expect(wizardLang(wizard("Angebot für die Küche und das Bad"))).toBe("de");
    // Nouns alone say nothing; the language a wizard names decides.
    expect(wizardLang(wizard("Vertrag"))).toBe("en");
    expect(wizardLang({ ...wizard("Vertrag"), lang: "de" })).toBe("de");
    expect(wizardLang({ ...wizard("Angebot für die Küche und das Bad"), lang: "en" })).toBe("en");
    expect(slotText("2026-10-13T10:30:00+02:00")).toBe("Tue 13/10/2026, 10:30");
  });
});
