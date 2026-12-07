import { describe, expect, it } from "vitest";
import { checkView } from "./check.js";

const view = (...lines: string[]) => lines.join("\n");

describe("checkView", () => {
  it("takes a view of the catalog", () => {
    const check = checkView(
      view(
        "root = Column([title, days])",
        'title = Text("Next week", "h3")',
        "days = List([mon])",
        'mon = Row("Monday", "Site visit", "9:00")',
      ),
    );
    expect(check.issues).toEqual([]);
    expect(check.asks).toBe(false);
  });

  it("knows a view that asks", () => {
    const form = checkView(
      view(
        "root = Column([form])",
        'form = Form([when], "Send")',
        'when = Field("when", "date", "When?", true)',
      ),
    );
    expect(form.issues).toEqual([]);
    expect(form.asks).toBe(true);
    const ask = checkView(
      view("root = Column([b])", 'b = Button("Plan it", @ToAssistant("Plan Wednesday"))'),
    );
    expect(ask.issues).toEqual([]);
    expect(ask.asks).toBe(true);
  });
});
