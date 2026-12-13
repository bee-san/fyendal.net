import type { CardData } from "@fyendal/shared";

/** The printed type line: "Generic Token - Aura", "Assassin Action - Attack". */
export function cardTypeLine(data: Pick<CardData, "classes" | "types" | "subtypes">): string {
  return [...(data.classes ?? []), ...data.types.map((type) => type.replace("-", " "))].join(" ") +
    (data.subtypes?.length ? ` - ${data.subtypes.join(" ")}` : "");
}
