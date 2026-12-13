import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { precon } from "@fyendal/cards";
import { legalIntents } from "@fyendal/engine";
import type { GameIntent, ManualEdit, PresentedDeck, ServerMessage } from "@fyendal/shared";
import type { Queryable } from "../db.js";
import { encodeWireMessage } from "../errors.js";
import { PgRoomStore, isSandboxRoom, stateMessage, type SeatCredentials } from "../store.js";
import { freshDb } from "./testdb.js";

let db: Queryable;
let store: PgRoomStore;

beforeEach(async () => {
  db = await freshDb();
  store = new PgRoomStore(db, "rules-a");
});

afterEach(async () => {
  await (db as Queryable & { end(): Promise<void> }).end();
});

const DECKS = ["precon-asb", "precon-asr"] as const;
let commandCounter = 0;

function presentation(deckId: string): PresentedDeck {
  const pool = precon(deckId)!.pool;
  return { weaponIds: pool.weaponIds, equipment: {}, deck: pool.deck };
}

async function user(name: string): Promise<number> {
  const { rows } = await db.query(
    "INSERT INTO users (username, username_lc, pass_hash, created_at) VALUES ($1,$2,'hash',1) RETURNING id",
    [name, name.toLowerCase()],
  );
  return Number(rows[0]!.id);
}

type Seats = readonly [SeatCredentials, SeatCredentials];

async function privateGame(sandbox: boolean, visibility: "private" | "public" = "private"): Promise<{ code: string; seats: Seats }> {
  const users = [await user("Alice"), await user("Bob")] as const;
  const host = await store.createRoom(
    "cc", { deckId: DECKS[0], userId: users[0], username: "Alice" }, visibility, "legal", sandbox,
  );
  await db.query(
    `INSERT INTO room_presence (room_code, lease_id, token_hash, seat, last_seen_at)
     SELECT room_code, 'host', token_hash, seat, $2::bigint FROM room_seats WHERE room_code = $1 AND seat = 0`,
    [host.code, Date.now()],
  );
  const joined = await store.joinRoom(host.code, undefined, {
    allowPlayer: true, deckId: DECKS[1], userId: users[1], username: "Bob",
  });
  if (!joined.ok || joined.kind !== "player") throw new Error("join failed");
  const seats = [{ token: host.token, userId: users[0] }, { token: joined.token, userId: users[1] }] as const;
  const room = (await store.getRoom(host.code))!;
  expect(await store.chooseFirst(host.code, seats[room.prep!.dieWinner], true)).toMatchObject({ ok: true });
  for (const seat of [0, 1] as const) {
    const deck = presentation(DECKS[seat]);
    expect(await store.presentArena(host.code, seats[seat], { weaponIds: deck.weaponIds, equipment: {} }))
      .toMatchObject({ ok: true });
  }
  for (const seat of [0, 1] as const) {
    expect(await store.presentDeck(host.code, seats[seat], presentation(DECKS[seat]))).toMatchObject({ ok: true });
  }
  expect((await store.getRoom(host.code))!.state).not.toBeNull();
  return { code: host.code, seats };
}

async function soloGame(): Promise<{ code: string; seats: [SeatCredentials, SeatCredentials] }> {
  const userId = await user("Soloist");
  const created = await store.createSoloRoom(
    "cc", { deckId: DECKS[0], username: "Soloist", userId }, { deckId: DECKS[1] },
  );
  const real = { token: created.token, userId };
  const seats: [SeatCredentials, SeatCredentials] = [real, { ...real, actAs: 1 }];
  expect(await store.chooseFirst(created.code, seats[1], true)).toMatchObject({ ok: true });
  for (const seat of [0, 1] as const) {
    const deck = presentation(DECKS[seat]);
    expect(await store.presentArena(created.code, seats[seat], { weaponIds: deck.weaponIds, equipment: {} }))
      .toMatchObject({ ok: true });
  }
  for (const seat of [0, 1] as const) {
    expect(await store.presentDeck(created.code, seats[seat], presentation(DECKS[seat]))).toMatchObject({ ok: true });
  }
  expect((await store.getRoom(created.code))!.state).not.toBeNull();
  return { code: created.code, seats };
}

async function edit(code: string, credentials: SeatCredentials, seat: 0 | 1, change: ManualEdit) {
  const room = (await store.getRoom(code))!;
  const command = { id: `edit-${++commandCounter}`, expectedVersion: room.version };
  return store.sandboxEdit(code, credentials, seat, change, command);
}

function codeOf(error: string) {
  const wire = encodeWireMessage({ type: "error", message: error });
  return wire.type === "error" ? wire.code : null;
}

describe("sandbox edits", () => {
  it("lets a private sandbox player edit counters on both seats but cards only on their own", async () => {
    const { code, seats } = await privateGame(true);
    expect(await edit(code, seats[0], 0, { kind: "set-life", life: 333 })).toMatchObject({ ok: true });
    expect(await edit(code, seats[0], 0, { kind: "set-resources", resources: 4 })).toMatchObject({ ok: true });
    const room = (await store.getRoom(code))!;
    expect(room.state!.players[0]!.life).toBe(333);
    expect(room.state!.players[0]!.resources).toBe(4);
    const opponentView = stateMessage(room, 1);
    if (opponentView?.type !== "state") throw new Error("expected state");
    expect(opponentView.view.players[0]!.life).toBe(333);
    expect(JSON.stringify(opponentView.view.logEntries)).toContain("engine.log.admin.life.gained");
    expect(JSON.stringify(opponentView.view.logEntries)).toContain("engine.log.admin.resources.gained");

    expect(await edit(code, seats[0], 1, { kind: "set-life", life: 1 })).toMatchObject({ ok: true });
    for (const change of [{ kind: "shuffle-deck" }, { kind: "draw-card" }] as const) {
      const refused = await edit(code, seats[0], 1, change);
      expect(refused.ok).toBe(false);
      if (!refused.ok) expect(codeOf(refused.error)).toBe("SANDBOX_SEAT_FORBIDDEN");
    }
    expect(await edit(code, seats[1], 1, { kind: "set-life", life: 5 })).toMatchObject({ ok: true });
    expect((await store.getRoom(code))!.state!.players[1]!.life).toBe(5);
  });

  it("refuses card and deck edits outside sandbox rooms", async () => {
    const { code, seats } = await privateGame(false);
    const state = (await store.getRoom(code))!.state!;
    for (const change of [
      { kind: "shuffle-deck" },
      { kind: "reveal-deck" },
      { kind: "reorder-deck", instanceIds: state.players[0]!.deck.map((card) => card.instanceId) },
      { kind: "move-card", instanceId: state.players[0]!.hand[0]!.instanceId, to: "graveyard" },
    ] satisfies ManualEdit[]) {
      const refused = await edit(code, seats[0], 0, change);
      expect(refused.ok).toBe(false);
      if (!refused.ok) expect(codeOf(refused.error), change.kind).toBe("SANDBOX_REQUIRED");
    }
  });

  it("refuses spectators and unknown tokens", async () => {
    const { code } = await privateGame(true);
    const watcherId = await user("Watcher");
    const watcher = await store.joinRoom(code, undefined, {
      allowPlayer: false, userId: watcherId, username: "Watcher",
    });
    if (!watcher.ok) throw new Error(watcher.error);
    expect(watcher.kind).toBe("spectator");
    for (const credentials of [{ token: watcher.token, userId: watcherId }, { token: "not-a-token" }]) {
      for (const seat of [0, 1] as const) {
        const refused = await edit(code, credentials, seat, { kind: "set-life", life: 10 });
        expect(refused).toEqual({ ok: false, error: "not a player in this room" });
      }
    }
  });

  it("refuses out-of-range values and edits after game over", async () => {
    const { code, seats } = await privateGame(true);
    const range = await edit(code, seats[0], 0, { kind: "set-life", life: 1000 });
    expect(range.ok).toBe(false);
    if (!range.ok) expect(codeOf(range.error)).toBe("SANDBOX_EDIT_UNAVAILABLE");
    expect(await store.applyIntent(code, seats[0], { kind: "concede" })).toMatchObject({ ok: true });
    const over = await edit(code, seats[1], 1, { kind: "set-life", life: 10 });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(codeOf(over.error)).toBe("SANDBOX_EDIT_UNAVAILABLE");
  });

  it("lets the solo owner edit both seats whoever is acting", async () => {
    const { code, seats } = await soloGame();
    const acting = (await store.getRoom(code))!.state!.priorityPlayer;
    for (const [index, credentials] of seats.entries()) {
      for (const seat of [0, 1] as const) {
        expect(await edit(code, credentials, seat, { kind: "set-life", life: 10 * index + seat + 1 })).toMatchObject({ ok: true });
      }
    }
    const state = (await store.getRoom(code))!.state!;
    expect(state.players.map((p) => p.life)).toEqual([11, 12]);
    expect(state.priorityPlayer).toBe(acting);
    const room = (await store.getRoom(code))!;
    expect(await store.sandboxEdit(code, seats[0], 0, { kind: "set-life", life: 9 }))
      .toEqual({ ok: false, error: "solo actions require an expected room version" });
    expect(room.version).toBe((await store.getRoom(code))!.version);
  });

  it("fences stale versions and deduplicates command ids", async () => {
    const { code, seats } = await privateGame(true);
    const room = (await store.getRoom(code))!;
    const command = { id: "dup-edit", expectedVersion: room.version };
    const first = await store.sandboxEdit(code, seats[0], 0, { kind: "set-life", life: 12 }, command);
    expect(first).toMatchObject({ ok: true, version: room.version + 1 });
    expect(await store.sandboxEdit(code, seats[0], 0, { kind: "set-life", life: 12 }, command)).toEqual(first);
    expect((await store.getRoom(code))!.version).toBe(room.version + 1);
    const stale = await store.sandboxEdit(code, seats[0], 0, { kind: "set-life", life: 13 }, {
      id: "stale-edit", expectedVersion: room.version,
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(codeOf(stale.error)).toBe("RESYNC_REQUIRED");
    expect((await store.getRoom(code))!.state!.players[0]!.life).toBe(12);
  });

  it("undo restores the pre-edit state", async () => {
    const { code, seats } = await soloGame();
    const before = (await store.getRoom(code))!.state!;
    expect(await edit(code, seats[0], 1, { kind: "set-resources", resources: 7 })).toMatchObject({ ok: true });
    expect((await store.getRoom(code))!.state!.players[1]!.resources).toBe(7);
    const room = (await store.getRoom(code))!;
    expect(await store.undo(code, seats[0], "last-action", { id: "undo-edit", expectedVersion: room.version }))
      .toMatchObject({ ok: true });
    const restored = (await store.getRoom(code))!.state!;
    expect(restored.players[1]!.resources).toBe(before.players[1]!.resources);
    expect(restored.players.map((p) => p.life)).toEqual(before.players.map((p) => p.life));
    expect(JSON.stringify(restored.log)).not.toContain("engine.log.admin.resources");
  });

  it("shows a private sandbox player their own deck in order, and nobody else", async () => {
    const { code, seats } = await privateGame(true);
    const room = (await store.getRoom(code))!;
    const order = (seat: number) => room.state!.players[seat]!.deck.map((card) => card.instanceId);
    const own = viewOf(stateMessage(room, 0));
    expect(own.players[0]!.deck?.map((card) => card.instanceId)).toEqual(order(0));
    expect(own.players[1]!.deck).toBeUndefined();
    const opponent = viewOf(stateMessage(room, 1));
    expect(opponent.players[1]!.deck?.map((card) => card.instanceId)).toEqual(order(1));
    expect(opponent.players[0]!.deck).toBeUndefined();
    expect(viewOf(stateMessage(room, null)).players.map((p) => p.deck)).toEqual([undefined, undefined]);

    expect(await edit(code, seats[0], 0, { kind: "reorder-deck", instanceIds: [...order(0)].reverse() }))
      .toMatchObject({ ok: true });
    const edited = (await store.getRoom(code))!;
    const watcher = viewOf(stateMessage(edited, null));
    const rival = viewOf(stateMessage(edited, 1));
    for (const view of [watcher, rival]) {
      expect(view.players[0]!.deck).toBeUndefined();
      expect(JSON.stringify(view.logEntries)).toContain("engine.log.manual.deck.reordered");
    }
    const editEntry = JSON.stringify(rival.logEntries?.at(-1));
    expect(editEntry).not.toContain("cardId");
  });

  it("keeps decks hidden in a non-sandbox private room", async () => {
    const { code } = await privateGame(false);
    const room = (await store.getRoom(code))!;
    for (const viewer of [0, 1, null]) {
      expect(viewOf(stateMessage(room, viewer)).players.map((p) => p.deck)).toEqual([undefined, undefined]);
    }
  });

  it("shows the solo owner both decks and draws the chosen top card", async () => {
    const { code, seats } = await soloGame();
    let room = (await store.getRoom(code))!;
    const view = viewOf(stateMessage(room, 0));
    for (const seat of [0, 1]) {
      expect(view.players[seat]!.deck?.map((card) => card.instanceId))
        .toEqual(room.state!.players[seat]!.deck.map((card) => card.instanceId));
    }
    const turn = room.state!.activePlayer as 0 | 1;
    const ids = room.state!.players[turn]!.deck.map((card) => card.instanceId);
    const chosen = ids.at(-1)!;
    expect(await edit(code, seats[0], turn, { kind: "reorder-deck", instanceIds: [chosen, ...ids.slice(0, -1)] }))
      .toMatchObject({ ok: true });
    for (let guard = 0; guard < 40; guard++) {
      room = (await store.getRoom(code))!;
      if (room.state!.activePlayer !== turn) break;
      const actor = room.state!.pendingDecision?.player ?? room.state!.priorityPlayer;
      const intent = endTurnStep(legalIntents(room.state!, actor));
      const applied = await store.applyIntent(code, seats[actor as 0 | 1], intent, {}, {
        id: `end-${++commandCounter}`, expectedVersion: room.version,
      });
      expect(applied, JSON.stringify(intent)).toMatchObject({ ok: true });
    }
    room = (await store.getRoom(code))!;
    expect(room.state!.activePlayer).not.toBe(turn);
    expect(room.state!.players[turn]!.hand.map((card) => card.instanceId)).toContain(chosen);
  });

  it("undo restores the previous deck order", async () => {
    const { code, seats } = await soloGame();
    const before = (await store.getRoom(code))!.state!.players[1]!.deck.map((card) => card.instanceId);
    expect(await edit(code, seats[0], 1, { kind: "reorder-deck", instanceIds: [...before].reverse() }))
      .toMatchObject({ ok: true });
    expect(await edit(code, seats[0], 1, { kind: "shuffle-deck" })).toMatchObject({ ok: true });
    for (let undo = 0; undo < 2; undo++) {
      const room = (await store.getRoom(code))!;
      expect(await store.undo(code, seats[0], "last-action", { id: `undo-deck-${undo}`, expectedVersion: room.version }))
        .toMatchObject({ ok: true });
    }
    expect((await store.getRoom(code))!.state!.players[1]!.deck.map((card) => card.instanceId)).toEqual(before);
  });

  it("refuses moving the opponent's cards in a private room, by seat or by instance id", async () => {
    const { code, seats } = await privateGame(true);
    const state = (await store.getRoom(code))!.state!;
    const rivalCard = state.players[1]!.hand[0]!.instanceId;
    const bySeat = await edit(code, seats[0], 1, { kind: "move-card", instanceId: rivalCard, to: "graveyard" });
    expect(bySeat.ok).toBe(false);
    if (!bySeat.ok) expect(codeOf(bySeat.error)).toBe("SANDBOX_SEAT_FORBIDDEN");
    for (const instanceId of [rivalCard, state.players[1]!.deck[0]!.instanceId]) {
      const byId = await edit(code, seats[0], 0, { kind: "move-card", instanceId, to: "hand" });
      expect(byId.ok).toBe(false);
      if (!byId.ok) expect(codeOf(byId.error)).toBe("SANDBOX_EDIT_UNAVAILABLE");
    }
    expect((await store.getRoom(code))!.state!.players[1]!.hand.map((c) => c.instanceId)).toContain(rivalCard);
  });

  it("hides hand-to-deck and deck-to-hand cards from the opponent and spectators", async () => {
    const { code, seats } = await privateGame(true);
    const watcherId = await user("Watcher");
    const watcher = await store.joinRoom(code, undefined, { allowPlayer: false, userId: watcherId, username: "Watcher" });
    if (!watcher.ok) throw new Error(watcher.error);
    const state = (await store.getRoom(code))!.state!;
    const handCard = state.players[0]!.hand[0]!;
    const deckCard = state.players[0]!.deck.at(-1)!;
    expect(await edit(code, seats[0], 0, { kind: "move-card", instanceId: handCard.instanceId, to: "deck-top" }))
      .toMatchObject({ ok: true });
    expect(await edit(code, seats[0], 0, { kind: "move-card", instanceId: deckCard.instanceId, to: "hand" }))
      .toMatchObject({ ok: true });
    const room = (await store.getRoom(code))!;
    const names = [handCard, deckCard].map((card) => room.state!.cardsRef[card.cardId]!.name);
    for (const viewer of [1, null] as const) {
      const message = stateMessage(room, viewer);
      const view = viewOf(message);
      const recent = JSON.stringify({ log: view.log.slice(-2), entries: view.logEntries?.slice(-2) });
      expect(recent).toContain("engine.log.manual.card.moved.hidden");
      for (const name of names) expect(recent).not.toContain(name);
      for (const card of [handCard, deckCard]) expect(recent).not.toContain(`"cardId":"${card.cardId}"`);
      expect(view.players[0]!.deck).toBeUndefined();
      expect(view.players[0]!.hand?.some((card) => card.instanceId === deckCard.instanceId) ?? false).toBe(false);
      expect(message?.type === "state" && message.transition?.events).toEqual([
        { kind: "move", from: { kind: "deck", seat: 0 }, to: { kind: "hand", seat: 0 }, count: 1 },
      ]);
    }
    const ownLog = viewOf(stateMessage(room, 0)).log.slice(-2).join("\n");
    for (const name of names) expect(ownLog).toContain(name);
  });

  it("makes a card moved from deck to hand playable through normal intents", async () => {
    const { code, seats } = await privateGame(true);
    const state = (await store.getRoom(code))!.state!;
    const seat = state.activePlayer as 0 | 1;
    for (const card of state.players[seat]!.deck) {
      expect(await edit(code, seats[seat], seat, { kind: "move-card", instanceId: card.instanceId, to: "hand" }))
        .toMatchObject({ ok: true });
      const room = (await store.getRoom(code))!;
      const play = legalIntents(room.state!, seat)
        .find((intent) => intent.kind === "play-card" && intent.instanceId === card.instanceId);
      if (!play) continue;
      expect(await store.applyIntent(code, seats[seat], play)).toMatchObject({ ok: true });
      const after = (await store.getRoom(code))!.state!;
      expect(after.players[seat]!.hand.map((c) => c.instanceId)).not.toContain(card.instanceId);
      return;
    }
    throw new Error("no deck card became playable");
  });

  it("undo restores the zones before a move", async () => {
    const { code, seats } = await soloGame();
    const zones = async () => {
      const p = (await store.getRoom(code))!.state!.players[1]!;
      return [p.hand, p.deck, p.graveyard, p.banish].map((zone) => zone.map((card) => card.instanceId));
    };
    const before = await zones();
    const handCard = before[0]![0]!;
    expect(await edit(code, seats[0], 1, { kind: "move-card", instanceId: handCard, to: "banish" })).toMatchObject({ ok: true });
    expect((await zones())[3]).toContain(handCard);
    const room = (await store.getRoom(code))!;
    expect(await store.undo(code, seats[0], "last-action", { id: "undo-move", expectedVersion: room.version }))
      .toMatchObject({ ok: true });
    expect(await zones()).toEqual(before);
  });
});

describe("admin edits", () => {
  async function count(table: string): Promise<number> {
    return Number((await db.query(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0]!.n);
  }

  async function spectator(code: string): Promise<SeatCredentials> {
    const watcherId = await user("Watcher");
    const watcher = await store.joinRoom(code, undefined, { allowPlayer: false, userId: watcherId, username: "Watcher" });
    if (!watcher.ok || watcher.kind !== "spectator") throw new Error("spectate failed");
    return { token: watcher.token, userId: watcherId };
  }

  it.each(["private", "public"] as const)("let both players change either hero's counters in a %s room, without making it a sandbox", async (visibility) => {
    const { code, seats } = await privateGame(false, visibility);
    const [life0, life1] = (await store.getRoom(code))!.state!.players.map((p) => p.life) as [number, number];
    expect(await edit(code, seats[0], 1, { kind: "set-life", life: life1 - 3 })).toMatchObject({ ok: true });
    expect(await edit(code, seats[1], 0, { kind: "set-life", life: life0 + 2 })).toMatchObject({ ok: true });
    expect(await edit(code, seats[1], 1, { kind: "set-resources", resources: 3 })).toMatchObject({ ok: true });
    expect(await edit(code, seats[0], 1, { kind: "set-resources", resources: 1 })).toMatchObject({ ok: true });
    const room = (await store.getRoom(code))!;
    expect(room.state!.players.map((p) => [p.life, p.resources])).toEqual([[life0 + 2, 0], [life1 - 3, 1]]);
    expect(room.sandbox).toBe(false);
    expect(isSandboxRoom(room)).toBe(false);
    expect((await db.query("SELECT sandbox FROM replay_games WHERE room_code = $1", [code])).rows)
      .toEqual([{ sandbox: false }]);
    for (const viewer of [0, 1, null] as const) {
      const message = stateMessage(room, viewer);
      if (message?.type !== "state") throw new Error("expected state");
      expect(message.sandbox).toBeUndefined();
      expect(message.view.players.map((p) => p.deck)).toEqual([undefined, undefined]);
      const entries = message.view.logEntries!.slice(-4).map((entry) => ("message" in entry ? entry.message : null));
      expect(entries.map((entry) => entry?.id)).toEqual([
        "engine.log.admin.life.lost",
        "engine.log.admin.life.gained",
        "engine.log.admin.resources.gained",
        "engine.log.admin.resources.lost",
      ]);
      expect(entries[0]?.values).toEqual({
        actor: { kind: "player", seat: 0 }, player: { kind: "player", seat: 1 }, amount: 3,
      });
    }
  });

  it("refuses spectators and unknown tokens", async () => {
    const { code } = await privateGame(false);
    const before = (await store.getRoom(code))!;
    const watcher = await spectator(code);
    for (const credentials of [watcher, { token: "not-a-token" }]) {
      for (const seat of [0, 1] as const) {
        for (const change of [{ kind: "set-life", life: 3 }, { kind: "draw-card" }] as const) {
          expect(await edit(code, credentials, seat, change)).toEqual({ ok: false, error: "not a player in this room" });
        }
      }
    }
    expect((await store.getRoom(code))!.state).toEqual(before.state);
  });

  it("draws only for the caller's own seat, hiding the card from the opponent and spectators", async () => {
    const { code, seats } = await privateGame(false);
    const before = (await store.getRoom(code))!.state!;
    const top = before.players[0]!.deck[0]!;
    expect(await edit(code, seats[0], 0, { kind: "draw-card" })).toMatchObject({ ok: true });
    const refused = await edit(code, seats[0], 1, { kind: "draw-card" });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(codeOf(refused.error)).toBe("SANDBOX_SEAT_FORBIDDEN");
    const room = (await store.getRoom(code))!;
    expect(room.sandbox).toBe(false);
    expect(room.state!.players[0]!.hand.at(-1)!.instanceId).toBe(top.instanceId);
    expect(room.state!.players[0]!.deck).toHaveLength(before.players[0]!.deck.length - 1);
    const name = room.state!.cardsRef[top.cardId]!.name;
    expect(viewOf(stateMessage(room, 0)).players[0]!.hand!.map((card) => card.instanceId)).toContain(top.instanceId);
    for (const viewer of [1, null] as const) {
      const message = stateMessage(room, viewer);
      const view = viewOf(message);
      expect(view.log.at(-1)).toMatch(/used the admin menu: .* draws a card/);
      expect(view.log.at(-1)).not.toContain(name);
      expect(JSON.stringify(view.logEntries?.at(-1))).not.toContain("cardId");
      expect(view.players[0]!.handCount).toBe(before.players[0]!.hand.length + 1);
      expect(view.players[0]!.deck).toBeUndefined();
      expect(message?.type === "state" && message.transition?.events).toEqual([
        { kind: "move", from: { kind: "deck", seat: 0, position: "top" }, to: { kind: "hand", seat: 0 }, count: 1 },
      ]);
      expect(view.players[0]!.hand?.some((card) => card.instanceId === top.instanceId) ?? false).toBe(false);
    }
  });

  it("changes the turn player's action points, from either seat, only during that turn", async () => {
    const { code, seats } = await privateGame(false);
    const state = (await store.getRoom(code))!.state!;
    const turn = state.activePlayer as 0 | 1;
    const other = (1 - turn) as 0 | 1;
    expect(await edit(code, seats[other], turn, { kind: "set-action-points", actionPoints: 3 })).toMatchObject({ ok: true });
    expect((await store.getRoom(code))!.state!.players[turn]!.actionPoints).toBe(3);
    const refused = await edit(code, seats[turn], other, { kind: "set-action-points", actionPoints: 2 });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(codeOf(refused.error)).toBe("SANDBOX_EDIT_UNAVAILABLE");
  });

  it("undoes an admin edit in a non-sandbox room", async () => {
    const { code, seats } = await privateGame(false);
    const before = (await store.getRoom(code))!.state!;
    expect(await edit(code, seats[0], 1, { kind: "set-life", life: 11 })).toMatchObject({ ok: true });
    expect((await store.getRoom(code))!.state!.players[1]!.life).toBe(11);
    expect(await edit(code, seats[0], 0, { kind: "draw-card" })).toMatchObject({ ok: true });
    for (let step = 0; step < 2; step++) {
      const room = (await store.getRoom(code))!;
      expect(await store.undo(code, seats[1], "last-action", { id: `undo-admin-${step}`, expectedVersion: room.version }))
        .toMatchObject({ ok: true });
    }
    const restored = (await store.getRoom(code))!.state!;
    expect(restored.players.map((p) => p.life)).toEqual(before.players.map((p) => p.life));
    expect(restored.players[0]!.hand.map((card) => card.instanceId)).toEqual(before.players[0]!.hand.map((card) => card.instanceId));
    expect((await store.getRoom(code))!.sandbox).toBe(false);
  });

  it("ends the game at 0 life and records it as a lethal win", async () => {
    const { code, seats } = await privateGame(false, "public");
    const result = await edit(code, seats[1], 0, { kind: "set-life", life: 0 });
    expect(result).toMatchObject({ ok: true, replayFinalizationId: expect.any(String) });
    const room = (await store.getRoom(code))!;
    expect(room.state!.phase).toBe("game-over");
    expect(room.state!.winner).toBe(1);
    expect(room.sandbox).toBe(false);
    expect((await db.query("SELECT winner, end_reason FROM matches")).rows).toEqual([{ winner: 1, end_reason: "lethal" }]);
    expect(await count("hero_records")).toBeGreaterThan(0);
    const over = await edit(code, seats[0], 0, { kind: "set-life", life: 5 });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(codeOf(over.error)).toBe("SANDBOX_EDIT_UNAVAILABLE");
    expect(await store.undo(code, seats[0], "last-action", { id: "undo-lethal", expectedVersion: room.version }))
      .toEqual({ ok: false, error: "game is already over" });
  });
});

function viewOf(message: ServerMessage | null) {
  if (message?.type !== "state") throw new Error("expected state");
  return message.view;
}

/** Ends the turn without playing anything, arsenalling a card so the end phase draws one. */
function endTurnStep(legal: GameIntent[]): GameIntent {
  const passive = legal.find((intent) => intent.kind === "choose") ?? legal.find((intent) => intent.kind === "pass");
  if (!passive) throw new Error(`no passive intent in ${JSON.stringify(legal)}`);
  return passive;
}
