import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SandboxPanel, canOpenAdmin, canOpenSandbox, sandboxCounterEdits, type SandboxSeat } from "./SandboxPanel.js";
import { TestI18nProvider } from "../i18n/TestI18nProvider.js";

const SEATS: SandboxSeat[] = [
  { seat: 0, heroName: "Dorinthea", life: 20, resources: 0, actionPoints: 1 },
  { seat: 1, heroName: "Rhinar", life: 18, resources: 2, actionPoints: null },
];

function render(overrides: Partial<ComponentProps<typeof SandboxPanel>> = {}): string {
  return renderToStaticMarkup(
    <TestI18nProvider locale="en">
      <SandboxPanel
        seats={SEATS}
        pending={false}
        refusal={null}
        onEdit={vi.fn(() => true)}
        onClearRefusal={vi.fn()}
        onClose={vi.fn()}
        {...overrides}
      />
    </TestI18nProvider>,
  );
}

describe("SandboxPanel", () => {
  it("lists each zone with its card count when zones can be opened", () => {
    const seats: SandboxSeat[] = [{ ...SEATS[0]!, zones: { hand: 4, deck: null, graveyard: 0, banish: 2 } }];
    const html = render({ seats, onOpenZone: vi.fn() });
    expect(html).toContain(">Cards</h3>");
    expect(html).toMatch(/data-sandbox-zone="hand"[^>]*>Hand \(4\)</);
    expect(html).toMatch(/data-sandbox-zone="deck"[^>]*disabled=""[^>]*>Deck \(0\)</);
    expect(html).toMatch(/data-sandbox-zone="graveyard"[^>]*disabled=""[^>]*>Graveyard \(0\)</);
    expect(html).toMatch(/data-sandbox-zone="banish"[^>]*>Banished \(2\)</);
    expect(render({ seats })).not.toContain("data-sandbox-zone");
    expect(render({ onOpenZone: vi.fn() })).not.toContain("data-sandbox-zone");
  });

  it("shows a tab per seat, labelled by hero", () => {
    const html = render({ initialSeat: 1 });
    expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/g)).toHaveLength(2);
    expect(html).toMatch(/aria-selected="false"[^>]*>Dorinthea<\/button>/);
    expect(html).toMatch(/aria-selected="true"[^>]*>Rhinar<\/button>/);
    expect(html).toContain('value="18"');
    expect(html).toContain('value="2"');
  });

  it("is titled Admin and marks the viewer's own hero", () => {
    const html = render({ seats: [{ ...SEATS[0]!, yours: true }, SEATS[1]!] });
    expect(html).toContain(">Admin</h2>");
    expect(html).toMatch(/aria-selected="true"[^>]*>Dorinthea \(you\)<\/button>/);
    expect(html).toMatch(/aria-selected="false"[^>]*>Rhinar<\/button>/);
  });

  it("shows action points only for the hero whose turn it is", () => {
    const own = render();
    expect(own).toContain('aria-label="Increase Action points"');
    expect(own).toContain("0–99");
    const opponent = render({ initialSeat: 1 });
    expect(opponent).not.toContain("Action points");
    expect(opponent).toContain('aria-label="Increase Life"');
    expect(opponent).toContain('aria-label="Decrease Floating resources"');
  });

  it("lets life go down to 0", () => {
    expect(render()).toContain("0–999");
  });

  it("offers a draw only for seats the viewer controls", () => {
    const seats: SandboxSeat[] = [{ ...SEATS[0]!, deckCount: 31 }, SEATS[1]!];
    expect(render({ seats })).toMatch(/<div class="sandbox-section sandbox-draw"><button type="button">Draw a card \(31 left\)<\/button>/);
    expect(render({ seats: [{ ...SEATS[0]!, deckCount: 0 }] })).toMatch(/<button type="button" disabled="">Draw a card \(0 left\)/);
    expect(render({ seats, pending: true })).toMatch(/<button type="button" disabled="">Draw a card/);
    expect(render({ seats, initialSeat: 1 })).not.toContain("Draw a card");
  });

  it("shows only one seat without tabs when given one", () => {
    const html = render({ seats: [SEATS[0]!] });
    expect(html).not.toContain('role="tab"');
    expect(html).toContain('class="sandbox-seat-name">Dorinthea</p>');
    expect(html).not.toContain("Rhinar");
    expect(html).toContain('value="20"');
  });

  it("disables Apply until something changes and shows a refusal reason", () => {
    const html = render({ refusal: "SANDBOX_EDIT_UNAVAILABLE" });
    expect(html).toMatch(/<button type="submit" class="btn-primary sandbox-apply" disabled="">Apply<\/button>/);
    expect(html).toContain('role="alert"');
    expect(html).toContain("That change isn&#x27;t allowed right now");
    expect(render({ refusal: "SANDBOX_SEAT_FORBIDDEN" })).toContain("You can only do that to your own hero.");
  });

  it("sends only the changed counters, life first", () => {
    expect(sandboxCounterEdits(SEATS[1]!, { life: 18, resources: 2, actionPoints: null })).toEqual([]);
    expect(sandboxCounterEdits(SEATS[1]!, { life: 0, resources: 5, actionPoints: null })).toEqual([
      { kind: "set-life", life: 0 },
      { kind: "set-resources", resources: 5 },
    ]);
    expect(sandboxCounterEdits(SEATS[0]!, { life: 20, resources: 0, actionPoints: 3 })).toEqual([
      { kind: "set-action-points", actionPoints: 3 },
    ]);
    // A turn ending under the draft drops its action points.
    expect(sandboxCounterEdits(SEATS[1]!, { life: 18, resources: 2, actionPoints: 3 })).toEqual([]);
  });
});

describe("canOpenAdmin", () => {
  const live = { spectating: false, replaying: false, yourSeat: 0, gameOver: false };
  it("is available to seated players in every live game", () => {
    expect(canOpenAdmin(live)).toBe(true);
    expect(canOpenAdmin({ ...live, yourSeat: 1 })).toBe(true);
    expect(canOpenAdmin({ ...live, spectating: true })).toBe(false);
    expect(canOpenAdmin({ ...live, replaying: true })).toBe(false);
    expect(canOpenAdmin({ ...live, yourSeat: null })).toBe(false);
    expect(canOpenAdmin({ ...live, gameOver: true })).toBe(false);
  });
});

describe("canOpenSandbox", () => {
  const live = { sandbox: true, botGame: false, spectating: false, replaying: false, yourSeat: 0, gameOver: false };
  it("is available only to seated players in a live sandbox or bot game", () => {
    expect(canOpenSandbox(live)).toBe(true);
    expect(canOpenSandbox({ ...live, sandbox: false })).toBe(false);
    expect(canOpenSandbox({ ...live, sandbox: false, botGame: true })).toBe(true);
    expect(canOpenSandbox({ ...live, sandbox: false, botGame: true, spectating: true })).toBe(false);
    expect(canOpenSandbox({ ...live, sandbox: false, botGame: true, gameOver: true })).toBe(false);
    expect(canOpenSandbox({ ...live, spectating: true })).toBe(false);
    expect(canOpenSandbox({ ...live, replaying: true })).toBe(false);
    expect(canOpenSandbox({ ...live, yourSeat: null })).toBe(false);
    expect(canOpenSandbox({ ...live, gameOver: true })).toBe(false);
  });
});
