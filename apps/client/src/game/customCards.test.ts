import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CardArtwork, CardFace } from "./Card.js";
import { resolveCardImageUrls } from "./cardImageUrl.js";
import { cardData } from "@fyendal/cards/client";

vi.mock("../../../../packages/cards/src/data/custom-cards.json", () => ({
  default: [
    {
      name: "Big Bonk", types: ["action"], subtypes: ["attack"], pitch: 1, cost: 2, attack: 6, defense: 3,
      keywords: ["Go again"], text: "Go again\nWhen this hits, gain 1{h}.",
    },
    { name: "Bun, Baker of Doom", types: ["hero"], classes: ["guardian"], life: 23, intellect: 3, image: "bun.png" },
    { name: "Lucky Hat", types: ["equipment"], subtypes: ["head"], defense: 1, image: "https://example.com/hat.webp" },
  ],
}));

const face = (cardId: string, size: "hand" | "preview") =>
  renderToStaticMarkup(createElement(CardFace, { card: { instanceId: 1, cardId, owner: 0 }, size }));

describe("custom cards in the client", () => {
  it("draws a card without a picture as readable text", () => {
    expect(resolveCardImageUrls("CUSTOMBIGBONK1", cardData.CUSTOMBIGBONK1)).toEqual([]);
    for (const size of ["hand", "preview"] as const) {
      const html = face("CUSTOMBIGBONK1", size);
      expect(html).not.toContain("c-img");
      expect(html).toContain("pitch-red");
      expect(html).toContain('<div class="c-cost">2</div>');
      expect(html).toContain('<div class="c-name">Big Bonk</div>');
      expect(html).toContain('<div class="c-type">action - attack</div>');
      expect(html).toContain("When this hits, gain 1");
      expect(html).toContain('src="/icons/life.png"');
      expect(html).toContain('<span class="c-atk">6</span>');
    }
    const artwork = renderToStaticMarkup(createElement(CardArtwork, { cardId: "CUSTOMBIGBONK1", alt: "Big Bonk" }));
    expect(artwork).not.toContain("card-artwork-image");
    expect(artwork).toContain('<span class="c-type">action - attack</span>');
    expect(artwork).toContain('src="/icons/life.png"');
  });

  it("shows a picture from the custom-cards folder or a full address", () => {
    expect(resolveCardImageUrls("CUSTOMBUNBAKEROFDOOM", cardData.CUSTOMBUNBAKEROFDOOM))
      .toEqual(["/custom-cards/bun.png"]);
    expect(face("CUSTOMBUNBAKEROFDOOM", "hand")).toContain('src="/custom-cards/bun.png"');
    expect(face("CUSTOMLUCKYHAT", "preview")).toContain('src="https://example.com/hat.webp"');
  });
});
