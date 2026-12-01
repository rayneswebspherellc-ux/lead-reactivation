import { describe, expect, it } from "vitest";
import { Importer } from "../src/lib/import";
import { findAmounts, formatAmount } from "../src/lib/money";

describe("budgets in the lead's own words", () => {
  it("reads common ways agents' leads write budgets, and ignores small or bare numbers", () => {
    const f = (t: string) => findAmounts(t).map(formatAmount);
    expect(f("budget AED 2.5M")).toEqual(["AED 2.5M"]);
    expect(f("around 1.2 million dirhams")).toEqual(["AED 1.2M"]);
    expect(f("BHD 180k max")).toEqual(["BHD 180K"]);
    expect(f("850,000 USD")).toEqual(["$850K"]);
    expect(f("₦150m in Lekki")).toEqual(["₦150M"]);
    expect(f("٢ مليون درهم")).toEqual(["AED 2M"]);
    expect(f("CAD 1,250,000")).toEqual(["C$1.25M"]);
    expect(f("$50 deposit")).toEqual([]);
    expect(f("I have 2.5m")).toEqual([]);
    expect(f("3 bd 2 ba")).toEqual([]);
  });

  it("counts only what the lead wrote, never the agent's prices", async () => {
    const imp = new Importer();
    await imp.addFile(
      "WhatsApp Chat with Omar.txt",
      new TextEncoder().encode(
        "01/06/2026, 10:00 - Omar: Looking for a villa, budget 1.5 to 2M AED\n" +
          "01/06/2026, 10:30 - Layla: I have one at AED 9M\n" +
          "02/06/2026, 10:30 - Layla: Hello?\n",
      ),
    );
    await imp.addFile(
      "WhatsApp Chat with Mona.txt",
      new TextEncoder().encode("01/06/2026, 10:00 - Mona: Hi\n01/06/2026, 10:30 - Layla: Hello Mona\n"),
    );
    const res = imp.finish();
    const omar = res.leads.find((l) => l.name === "Omar")!;
    expect(omar.budgets).toEqual([{ currency: "AED", amount: 2_000_000 }]);
  });
});
