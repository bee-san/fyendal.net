import { describe, expect, it } from "vitest";
import type { CardData, CardPoolMode, DeckPool, Format } from "@fyendal/shared";
import { CUSTOM_SET, decodeCustomCards, isCustomCard } from "../customCards.js";
import { cardData, cardList, customWeaponScripts, formatLegalityIssues, isImplemented } from "../index.js";
import { validatePresentationAgainstCards } from "../presentation.js";

const SOURCE = "custom-cards.json";
const realCards = cardList.filter((card) => !isCustomCard(card));

function decode(cards: unknown[]): ReturnType<typeof decodeCustomCards> {
  return decodeCustomCards(cards, realCards, SOURCE);
}

const FIXTURES = [
  {
    name: "Big Bonk",
    types: ["action"],
    subtypes: ["Attack"],
    classes: ["Guardian"],
    pitch: 1,
    cost: 2,
    attack: 7,
    defense: 3,
    keywords: ["Go again"],
    text: "Go again",
  },
  { name: "Duck and Cover", types: ["defense reaction"], pitch: "blue", defense: 4 },
  { name: "Lucky Hat", types: ["equipment"], subtypes: ["head"], defense: 1, keywords: ["Blade Break"] },
  { name: "Rolling Pin", types: ["weapon"], subtypes: ["club", "1h"], cost: 2, attack: 3 },
  { id: "BUN001", name: "Bun, Baker of Doom", types: ["hero"], life: 20, intellect: 4, image: "bun.png" },
];

describe("custom card loader", () => {
  it("fills in ids, the CUSTOM set and the canonical spelling of types", () => {
    const { cards, images } = decode(FIXTURES);
    expect(cards.map((card) => card.id)).toEqual([
      "CUSTOMBIGBONK1",
      "CUSTOMDUCKANDCOVER3",
      "CUSTOMLUCKYHAT",
      "CUSTOMROLLINGPIN",
      "BUN001",
    ]);
    expect(cards.every((card) => card.set === CUSTOM_SET)).toBe(true);
    expect(cards[0]).toEqual({
      id: "CUSTOMBIGBONK1",
      name: "Big Bonk",
      types: ["action"],
      text: "Go again",
      pitch: 1,
      cost: 2,
      attack: 7,
      defense: 3,
      classes: ["guardian"],
      subtypes: ["attack"],
      keywords: ["Go again"],
      set: CUSTOM_SET,
    });
    expect(cards[1]).toMatchObject({ types: ["defense-reaction"], pitch: 3, text: "" });
    expect(images).toEqual({ BUN001: "bun.png" });
  });

  it("puts several types in printed order and accepts a lone word for a list", () => {
    const [card] = decode([{ name: "Evo Thing", types: ["instant", "equipment"], subtypes: "arms" }]).cards;
    expect(card).toMatchObject({ types: ["equipment", "instant"], subtypes: ["arms"] });
  });

  it("names names without Latin letters by a stable hash", () => {
    const first = decode([{ name: "大锤", types: ["action"], pitch: 1 }]).cards[0]!.id;
    expect(first).toMatch(/^CUSTOM[0-9A-F]+1$/);
    expect(decode([{ name: "大锤", types: ["action"], pitch: 1 }]).cards[0]!.id).toBe(first);
  });

  it("accepts an empty list", () => {
    expect(decode([])).toEqual({ cards: [], images: {} });
  });

  it.each([
    [{ name: "X", types: ["action"], power: 3 }, 'card 1 "X": unknown field "power"'],
    [{ name: "X", types: ["action"], set: "WTR" }, 'card 1 "X": leave out "set"'],
    [{ name: "X", types: ["action"], color: 1 }, 'card 1 "X": use "pitch"'],
    [{ types: ["action"] }, 'card 1: "name" is required'],
    [{ name: "X" }, 'card 1 "X": "types" is required'],
    [{ name: "X", types: ["spell"] }, 'card 1 "X": "types": "spell" is not a card type'],
    [{ name: "X", types: ["action"], pitch: 5 }, 'card 1 "X": "pitch" must be 1 (red), 2 (yellow) or 3 (blue)'],
    [{ name: "X", types: ["action"], pitch: [1] }, 'card 1 "X": "pitch" must be'],
    [{ name: "X", types: ["action"], cost: -1 }, 'card 1 "X": "cost" must be a whole number'],
    [{ name: "X", types: ["action"], attack: "3" }, 'card 1 "X": "attack" must be a whole number'],
    [{ name: "X", types: ["action"], text: 3 }, 'card 1 "X": "text" must be text'],
    [{ name: "X", types: ["action"], classes: [""] }, 'card 1 "X": "classes" must be a list of words'],
    [{ name: "X", types: ["action"], id: "custom-x" }, 'card 1 "X": "id" must be capital letters and digits'],
    [{ name: "X", types: ["action"], image: "../x.png" }, 'card 1 "X": "image" must be'],
    [{ name: "X", types: ["action"], image: "art/x.png" }, 'card 1 "X": "image" must be'],
    [{ name: "X", types: ["hero"], life: 20 }, 'card 1 "X": a hero needs "life" and "intellect"'],
    [{ name: "X", types: ["equipment"], defense: 1 }, 'card 1 "X": equipment needs one of the subtypes'],
    ["Big Bonk", "card 1: expected a card like"],
  ])("refuses %j", (card, message) => {
    expect(() => decode([card])).toThrow(`${SOURCE}, ${message}`);
  });

  it("names the card at fault among several", () => {
    expect(() => decode([...FIXTURES, { name: "Bad", types: ["action"], cost: 1.5 }]))
      .toThrow(`${SOURCE}, card 6 "Bad": "cost" must be a whole number`);
  });

  it("refuses a name and pitch a real card already has", () => {
    expect(() => decode([{ name: "raging  onslaught", types: ["action"], pitch: 2 }]))
      .toThrow(`${SOURCE}, card 1 "raging  onslaught": a real card is already called "raging  onslaught" (yellow)`);
    expect(() => decode([{ name: "Rhinar", types: ["hero"], life: 20, intellect: 4 }]))
      .toThrow('a real card is already called "Rhinar"');
    // Another pitch is another card.
    expect(decode([{ name: "En Garde", types: ["action"], pitch: 2 }]).cards).toHaveLength(1);
  });

  it("refuses two custom cards with the same name and pitch", () => {
    expect(() => decode([FIXTURES[0], { ...FIXTURES[0], text: "" }]))
      .toThrow(`${SOURCE}, card 2 "Big Bonk": card 1 has the same name and pitch`);
  });

  it("refuses an id already taken", () => {
    expect(() => decode([{ id: "WTR001", name: "X", types: ["action"] }]))
      .toThrow('card 1 "X": id "WTR001" belongs to a real card');
    expect(() => decode([{ name: "Bonk", types: ["action"], pitch: 1 }, { name: "Bonk 1", types: ["action"] }]))
      .toThrow(`card 2 "Bonk 1": id "CUSTOMBONK1" is also card 1's; give one of them its own "id"`);
  });
});

describe("custom cards in decks", () => {
  const custom = decode(FIXTURES).cards;
  const fillers = decode(Array.from({ length: 20 }, (_, index) => ({
    name: `Filler ${index + 1}`, types: ["action"], subtypes: ["attack"], pitch: 1, cost: 0, attack: 1,
  }))).cards;
  const cards: Record<string, CardData> = {
    ...cardData,
    ...Object.fromEntries([...custom, ...fillers].map((card) => [card.id, card])),
  };
  const [bigBonk, duck, hat, pin, bun] = custom as [CardData, CardData, CardData, CardData, CardData];

  it("counts as implemented without a script or a vanilla entry", () => {
    for (const card of custom) expect(isImplemented(card), card.name).toBe(true);
  });

  it("gives an unscripted weapon a once-per-turn attack for its cost", () => {
    expect(customWeaponScripts(custom)).toEqual({
      CUSTOMROLLINGPIN: { activated: { cost: 2, isAttack: true, goAgain: false, oncePerTurn: true } },
    });
  });

  const pool = (copies: number, size: number): DeckPool => ({
    heroId: bun.id,
    weaponIds: [pin.id],
    equipmentPool: [hat.id],
    deck: [bigBonk, duck, ...fillers].flatMap((card) => Array<string>(copies).fill(card.id)).slice(0, size),
    sideboard: [],
  });
  const presented = (deckPool: DeckPool) => ({
    weaponIds: deckPool.weaponIds,
    equipment: { head: hat.id },
    deck: deckPool.deck,
  });
  const decks: [Format, DeckPool][] = [["cc", pool(3, 60)], ["silver-age", pool(2, 40)]];
  const modes: CardPoolMode[] = ["legal", "future", "open"];

  it.each(decks.flatMap(([format, deckPool]) => modes.map((mode) => [format, mode, deckPool] as const)))(
    "is legal in %s with the %s card pool",
    (format, mode, deckPool) => {
      expect(formatLegalityIssues(cards, deckPool, format, { cardPoolMode: mode })).toEqual([]);
      expect(validatePresentationAgainstCards(cards, deckPool, presented(deckPool), format, { cardPoolMode: mode }).ok)
        .toBe(true);
    },
  );

  it("keeps the copy limit outside the open card pool", () => {
    const base = pool(2, 40);
    const extra = { ...base, deck: [...base.deck, bigBonk.id] };
    expect(formatLegalityIssues(cards, extra, "silver-age").map((issue) => issue.message))
      .toEqual(["too many copies of Big Bonk (3, max 2)"]);
    expect(formatLegalityIssues(cards, extra, "silver-age", { cardPoolMode: "open" })).toEqual([]);
  });
});
