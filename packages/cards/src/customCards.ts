import { CARD_TYPE_ORDER, objectKind, type CardData, type CardType, type Pitch } from "@fyendal/shared";
import { decodeCardDataList } from "./cardData.js";
import { functionalKey, normalizeCardName } from "./functional.js";

/** Set code of every card in data/custom-cards.json (see docs/custom-cards.md). */
export const CUSTOM_SET = "CUSTOM";

export function isCustomCard(card: Pick<CardData, "set"> | undefined): boolean {
  return card?.set === CUSTOM_SET;
}

export interface CustomCards {
  cards: CardData[];
  /** Card id -> its `image`: a full URL, or a file in the client's public/custom-cards/. */
  images: Record<string, string>;
}

const FIELDS = [
  "id", "name", "types", "text", "pitch", "cost", "attack", "defense", "life", "intellect",
  "classes", "subtypes", "keywords", "image",
] as const;
const NUMBER_FIELDS = ["cost", "attack", "defense", "life", "intellect"] as const;
const PITCHES: Readonly<Record<string, Pitch>> = { 1: 1, 2: 2, 3: 3, 4: 4, red: 1, yellow: 2, blue: 3 };
const PITCH_NAMES: Readonly<Record<Pitch, string>> = { 1: "red", 2: "yellow", 3: "blue", 4: "pitch 4" };
const SLOTS = ["head", "chest", "arms", "legs"];
// Log text tags printings as ⟦ID⟧ with capitals and digits only.
const ID_PATTERN = /^[A-Z0-9]{1,64}$/;

type Fail = (message: string) => never;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A list of words; a lone word counts as a list of one. */
function words(value: unknown, field: string, fail: Fail, example: string): string[] | undefined {
  if (value === undefined) return undefined;
  const list = typeof value === "string" ? [value] : value;
  if (!Array.isArray(list) || !list.every((item) => typeof item === "string" && item.trim() !== "")) {
    return fail(`"${field}" must be a list of words, like ${example}`);
  }
  return list.map((item: string) => item.trim());
}

function autoId(name: string, pitch: Pitch | undefined): string {
  const letters = name.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  // FNV-1a keeps names without Latin letters stable and distinct.
  let hash = 0x811c9dc5;
  for (const char of name) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0;
  return `${CUSTOM_SET}${(letters || hash.toString(16).toUpperCase()).slice(0, 48)}${pitch ?? ""}`;
}

function customCard(entry: unknown, fail: Fail): { card: CardData; image?: string } {
  if (!isRecord(entry)) return fail('expected a card like { "name": "…", "types": ["action"] }');
  for (const key of Object.keys(entry)) {
    if (key === "set") fail('leave out "set": custom cards are always CUSTOM');
    if (key === "color") fail('use "pitch": 1 (red), 2 (yellow) or 3 (blue) instead of "color"');
    if (!(FIELDS as readonly string[]).includes(key)) {
      fail(`unknown field "${key}"; the fields are ${FIELDS.join(", ")}`);
    }
  }

  if (typeof entry.name !== "string" || entry.name.trim() === "") fail('"name" is required');
  const name = (entry.name as string).trim();

  const typeWords = words(entry.types, "types", fail, '["action"]');
  if (!typeWords?.length) fail('"types" is required, like ["action"] or ["hero"]');
  const types = [...new Set(typeWords!.map((type) => type.toLowerCase().replace(/[\s_]+/g, "-")))];
  const badType = types.find((type) => !CARD_TYPE_ORDER.includes(type as CardType));
  if (badType) fail(`"types": "${badType}" is not a card type; use ${CARD_TYPE_ORDER.join(", ")}`);
  types.sort((a, b) => CARD_TYPE_ORDER.indexOf(a as CardType) - CARD_TYPE_ORDER.indexOf(b as CardType));

  if (!(entry.text === undefined || typeof entry.text === "string")) fail('"text" must be text in quotes');

  const pitchValue = entry.pitch;
  const pitch = typeof pitchValue === "number" || typeof pitchValue === "string"
    ? PITCHES[String(pitchValue).trim().toLowerCase()]
    : undefined;
  if (pitchValue !== undefined && pitch === undefined) {
    fail('"pitch" must be 1 (red), 2 (yellow) or 3 (blue), or left out');
  }

  for (const field of NUMBER_FIELDS) {
    const number = entry[field];
    if (!(number === undefined || Number.isSafeInteger(number) && (number as number) >= 0)) {
      fail(`"${field}" must be a whole number, 0 or more, or left out`);
    }
  }

  const classes = words(entry.classes, "classes", fail, '["warrior"]')?.map((word) => word.toLowerCase());
  const subtypes = words(entry.subtypes, "subtypes", fail, '["attack"]')?.map((word) => word.toLowerCase());
  const keywords = words(entry.keywords, "keywords", fail, '["Go again"]');

  if (!(entry.id === undefined || typeof entry.id === "string" && ID_PATTERN.test(entry.id))) {
    fail('"id" must be capital letters and digits only, like "CUSTOM001", or left out');
  }
  const image = entry.image;
  if (!(image === undefined || typeof image === "string" && (
    /^https?:\/\/\S+$/i.test(image) || /^[^/\\.\s][^/\\]*$/.test(image)
  ))) {
    fail('"image" must be a full https:// address or a file name in apps/client/public/custom-cards/');
  }

  const card: CardData = {
    id: (entry.id as string | undefined) ?? autoId(name, pitch),
    name,
    types: types as CardType[],
    text: (entry.text as string | undefined) ?? "",
    ...(pitch !== undefined ? { pitch } : {}),
    ...Object.fromEntries(NUMBER_FIELDS.flatMap((field) =>
      entry[field] === undefined ? [] : [[field, entry[field] as number]])),
    ...(classes ? { classes } : {}),
    ...(subtypes ? { subtypes } : {}),
    ...(keywords ? { keywords } : {}),
    set: CUSTOM_SET,
  };

  const kind = objectKind(card);
  if (kind === "hero" && (card.life === undefined || card.intellect === undefined)) {
    fail('a hero needs "life" and "intellect"');
  }
  const modular = keywords?.some((keyword) => keyword.toLowerCase() === "modular") === true;
  if (kind === "equipment" && !modular && !subtypes?.some((subtype) => SLOTS.includes(subtype))) {
    fail('equipment needs one of the subtypes "head", "chest", "arms" or "legs"');
  }
  return { card, ...(typeof image === "string" ? { image } : {}) };
}

/**
 * Decode data/custom-cards.json. Every card gets the CUSTOM set and, unless
 * it names one, an id made from its name and pitch. A card that would be
 * mistaken for a real card or another custom card is refused.
 */
export function decodeCustomCards(
  value: unknown,
  realCards: readonly CardData[],
  source = "custom-cards.json",
): CustomCards {
  if (!Array.isArray(value)) throw new Error(`${source}: expected a list of cards, [ {…}, {…} ]`);
  const realIds = new Set(realCards.map((card) => card.id));
  const realKeys = new Set(realCards.map((card) => functionalKey(normalizeCardName(card.name), card.pitch)));
  const ids = new Map<string, number>();
  const keys = new Map<string, number>();
  const cards: CardData[] = [];
  const images: Record<string, string> = {};

  value.forEach((entry, index) => {
    const named = isRecord(entry) && typeof entry.name === "string" ? ` "${entry.name}"` : "";
    const fail: Fail = (message) => {
      throw new Error(`${source}, card ${index + 1}${named}: ${message}`);
    };
    const { card, image } = customCard(entry, fail);
    const colour = card.pitch ? ` (${PITCH_NAMES[card.pitch]})` : "";

    const key = functionalKey(normalizeCardName(card.name), card.pitch);
    if (realKeys.has(key)) fail(`a real card is already called "${card.name}"${colour}; pick another name`);
    const twin = keys.get(key);
    if (twin !== undefined) fail(`card ${twin} has the same name and pitch`);
    keys.set(key, index + 1);

    const idHint = isRecord(entry) && entry.id === undefined ? '; give one of them its own "id"' : "";
    if (realIds.has(card.id)) fail(`id "${card.id}" belongs to a real card${idHint}`);
    const sameId = ids.get(card.id);
    if (sameId !== undefined) fail(`id "${card.id}" is also card ${sameId}'s${idHint}`);
    ids.set(card.id, index + 1);

    cards.push(card);
    if (image !== undefined) images[card.id] = image;
  });
  return { cards: decodeCardDataList(cards, source), images };
}
