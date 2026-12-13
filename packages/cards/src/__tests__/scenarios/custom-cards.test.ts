import { describe, expect, it, vi } from "vitest";
import { createGame, legalIntents } from "@fyendal/engine";
import type { Decklist } from "@fyendal/shared";
import { cardData, findPrinting, isImplemented, scripts } from "../../index.js";
import { scenario } from "../harness.js";

vi.mock("../../data/custom-cards.json", () => ({
  default: [
    {
      name: "Big Bonk", types: ["action"], subtypes: ["attack"], pitch: 1, cost: 2, attack: 7, defense: 3,
      keywords: ["Go again"], text: "Go again",
    },
    { name: "Duck and Cover", types: ["defense reaction"], pitch: 3, cost: 0, defense: 4 },
    { name: "Lucky Hat", types: ["equipment"], subtypes: ["head"], defense: 1, text: "" },
    { name: "Rolling Pin", types: ["weapon"], subtypes: ["club", "1h"], cost: 1, attack: 3 },
    { name: "Second Breakfast", types: ["instant"], pitch: 2, cost: 0, text: "Gain 2{h}." },
    { name: "Bun, Baker of Doom", types: ["hero"], life: 23, intellect: 3 },
  ],
}));

const NO_EQUIPMENT = { head: null, chest: null, arms: null, legs: null } as const;
const BUN = "bun, baker of doom|0";

describe("custom cards in play", () => {
  it("join the catalog as implemented cards", () => {
    const bonk = findPrinting("big bonk", 1);
    expect(bonk?.id).toBe("CUSTOMBIGBONK1");
    expect(cardData.CUSTOMBIGBONK1).toBe(bonk);
    for (const id of ["CUSTOMBIGBONK1", "CUSTOMDUCKANDCOVER3", "CUSTOMLUCKYHAT", "CUSTOMROLLINGPIN",
      "CUSTOMSECONDBREAKFAST2", "CUSTOMBUNBAKEROFDOOM"]) {
      expect(isImplemented(cardData[id]!), id).toBe(true);
    }
    expect(scripts.CUSTOMROLLINGPIN?.activated).toEqual({ cost: 1, isAttack: true, goAgain: false, oncePerTurn: true });
  });

  it("starts a hero with only life and intellect at those values", () => {
    const deck: Decklist = {
      heroId: "CUSTOMBUNBAKEROFDOOM",
      weaponIds: ["CUSTOMROLLINGPIN"],
      equipment: { head: "CUSTOMLUCKYHAT" },
      deck: Array<string>(40).fill("CUSTOMBIGBONK1"),
    };
    const state = createGame({ decklists: [deck, deck], seed: 1, cards: cardData, scripts });
    for (const player of state.players) {
      expect(player.life).toBe(23);
      expect(player.intellect).toBe(3);
    }
  });

  it("attacks with its power, keeps go again, and meets equipment and a defense reaction", () => {
    const game = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: BUN,
        hand: ["big bonk|1", "raging onslaught|2"],
        weapons: [],
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        heroKey: BUN,
        hand: ["duck and cover|3"],
        weapons: [],
        equipment: { ...NO_EQUIPMENT, head: "lucky hat|0" },
      },
    ] });

    game.play("big bonk|1").blockWith("lucky hat|0").passPriority().react("duck and cover|3");

    // 7 power into the hat's 1 and Duck and Cover's 4.
    game.expectLife(1, 21).expectAP(0, 1);
  });

  it("attacks once per turn with a weapon for its cost", () => {
    const game = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: BUN,
        hand: ["raging onslaught|2"],
        weapons: ["rolling pin|0"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", heroKey: BUN, weapons: [], equipment: NO_EQUIPMENT },
    ] });

    game.attackWithWeapon("rolling pin|0").blockWith().settle();
    game.expectLife(1, 20).expectResources(0, 1);

    game.state.players[0]!.actionPoints = 1;
    expect(legalIntents(game.state, 0).some((intent) => intent.kind === "activate-ability")).toBe(false);
  });

  it("plays an unscripted instant", () => {
    const game = scenario({ seats: [
      { hero: "rhinar", heroKey: BUN, hand: ["second breakfast|2"], weapons: [], equipment: NO_EQUIPMENT },
      { hero: "dorinthea", heroKey: BUN, weapons: [], equipment: NO_EQUIPMENT },
    ] });

    game.play("second breakfast|2").expectInZone(0, "second breakfast|2", "graveyard").expectLife(0, 23);
  });
});
