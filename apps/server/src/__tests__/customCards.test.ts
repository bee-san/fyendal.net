import { describe, expect, it, vi } from "vitest";
import type { CardPoolMode, Format } from "@fyendal/shared";
import { cardData, formatLegalityIssues } from "@fyendal/cards";
import { importDeck, parseDecklistText, validateDeck, validatePresentation } from "../decks.js";
import { register } from "../auth.js";
import { freshDb } from "./testdb.js";

vi.mock("../../../../packages/cards/src/data/custom-cards.json", () => ({
  default: [
    { name: "Bun, Baker of Doom", types: ["hero"], classes: ["guardian"], life: 23, intellect: 3 },
    { name: "Rolling Pin", types: ["weapon"], classes: ["guardian"], subtypes: ["hammer", "2h"], cost: 1, attack: 3 },
    { name: "Lucky Hat", types: ["equipment"], subtypes: ["head"], defense: 1 },
    { name: "Duck and Cover", types: ["defense-reaction"], pitch: 3, cost: 0, defense: 3 },
    ...Array.from({ length: 19 }, (_, index) => ({
      name: `Filler ${index + 1}`, types: ["action"], subtypes: ["attack"], pitch: 1, cost: 0, attack: 1,
    })),
  ],
}));

const fillers = Array.from({ length: 19 }, (_, index) => `Filler ${index + 1} (red)`);

function exportText(copies: number): string {
  return [
    "Hero: Bun, Baker of Doom",
    "",
    "1x Rolling Pin",
    "1x Lucky Hat",
    "",
    ...["Duck and Cover (blue)", ...fillers].map((line) => `${copies}x ${line}`),
  ].join("\n");
}

const decks: [Format, string][] = [["cc", exportText(3)], ["silver-age", exportText(2)]];
const modes: CardPoolMode[] = ["legal", "future", "open"];

describe("custom cards in decks", () => {
  it.each(decks.flatMap(([format, text]) => modes.map((mode) => [format, mode, text] as const)))(
    "a %s list of custom cards is legal with the %s card pool",
    (format, mode, text) => {
      const result = validateDeck(parseDecklistText(text), format);
      if (!result.ok) throw new Error(result.errors.concat(result.missing, result.unimplemented).join(", "));
      const pool = result.decklist;
      expect(cardData[pool.heroId]).toMatchObject({ name: "Bun, Baker of Doom", set: "CUSTOM", life: 23 });
      expect(pool.deck).toHaveLength(format === "cc" ? 60 : 40);
      expect(formatLegalityIssues(cardData, pool, format, { cardPoolMode: mode })).toEqual([]);
      const presented = { weaponIds: pool.weaponIds, equipment: { head: pool.equipmentPool[0]! }, deck: pool.deck };
      expect(validatePresentation(pool, presented, format, { cardPoolMode: mode })).toMatchObject({ ok: true });
    },
  );

  it("keeps the copy limit", () => {
    const result = validateDeck(parseDecklistText(`${exportText(2)}\n1x Duck and Cover (blue)`), "silver-age");
    if (!result.ok) throw new Error(result.errors.join(", "));
    expect(formatLegalityIssues(cardData, result.decklist, "silver-age").map((issue) => issue.message))
      .toEqual(["too many copies of Duck and Cover (3, max 2)"]);
  });

  it("imports through the paste-list route", async () => {
    const db = await freshDb();
    const registered = await register(db, "customdecks", "password1");
    if (!registered.ok) throw new Error("register failed");
    const { rows } = await db.query("SELECT id FROM users WHERE username_lc = $1", ["customdecks"]);
    const imported = await importDeck(db, Number(rows[0]!.id), { name: "Bun", format: "cc", text: exportText(3) });
    expect(imported).toMatchObject({ ok: true, deck: { heroName: "Bun, Baker of Doom" } });
  });
});
