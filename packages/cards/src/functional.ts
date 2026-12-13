import type { CardData } from "@fyendal/shared";

/**
 * Functional identity of a card: the same card reprinted in another set shares
 * one key, so scripts are registered once per functional card rather than per
 * printing. Pitch distinguishes the red/yellow/blue variants of a card.
 */
export function functionalKey(name: string, pitch?: number): string {
  return `${name.trim().toLowerCase().replace(/\s+/g, " ")}|${pitch ?? 0}`;
}

export function functionalKeyOf(card: CardData): string {
  return functionalKey(card.name, card.pitch);
}

/** Normalize a card name for human-provided input matching (decklist exports).
 *  Split cards are written "A // B" in our data; exports also use "A//B" or
 *  "A||B" — all normalize to the same key. Diacritics and Icelandic eth are
 *  folded to keyboard-friendly ASCII so exports such as "Jarl Vetreidi" still
 *  match the printed name "Jarl Vetreiði". */
export function normalizeCardName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/ð/g, "d")
    .replace(/\s*(?:\/\/|\|\|)\s*/g, " // ")
    .replace(/\s+/g, " ");
}
