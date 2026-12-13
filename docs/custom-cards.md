# Custom cards

Custom cards are cards of your own, written in one file:
`packages/cards/src/data/custom-cards.json`. It ships as an empty list, `[]`.
Add a card there and it can go in any deck, in every format and card pool.

The game plays a custom card's numbers for you: its cost, pitch, power,
defense, a hero's life and intellect, and the keywords Go again, Dominate,
Blade Break, Battleworn and Temper. Anything else its text says is played by
hand (see [Playing the text](#playing-the-text)).

## Adding a card

1. Add the card to `packages/cards/src/data/custom-cards.json`, for example:

   ```json
   [
     {
       "name": "Big Bonk",
       "types": ["action"],
       "subtypes": ["attack"],
       "classes": ["guardian"],
       "pitch": 1,
       "cost": 2,
       "attack": 7,
       "defense": 3,
       "keywords": ["Go again"],
       "text": "When this hits, draw a card.\nGo again"
     }
   ]
   ```

   Separate cards with a comma, as in the [examples](#examples).
2. Optionally, put its picture in `apps/client/public/custom-cards/` and add
   `"image": "big-bonk.png"` (see [Pictures](#pictures)).
3. Restart `pnpm dev`, or rebuild and redeploy both the server and the client.
   They must have the same file.
4. Put it in a deck (see [Decks](#decks)).

If the file has a mistake, the server, the client and the tests stop at
start-up with an error that names the card and the field, for example:

```text
packages/cards/src/data/custom-cards.json, card 2 "Duck and Cover": "pitch" must be 1 (red), 2 (yellow) or 3 (blue), or left out
```

## Fields

| Field | Needed | Meaning |
| --- | --- | --- |
| `name` | always | The card's name. A real card or another custom card may not have the same name and pitch. |
| `types` | always | `hero`, `weapon`, `equipment`, `action`, `instant`, `defense reaction`, `attack reaction`, and the other printed types. |
| `subtypes` | equipment and weapons | `["attack"]` for an attack; `head`, `chest`, `arms` or `legs` for equipment; `["sword", "1h"]` or `["hammer", "2h"]` for a weapon. |
| `classes` | no | `["guardian"]`, `["generic"]`, … |
| `pitch` | no | `1` (red), `2` (yellow) or `3` (blue). Leave it out for heroes, weapons and equipment. |
| `cost` | no | Resources to play it. For a weapon, the resources to attack with it. |
| `attack` | no | Power. |
| `defense` | no | Defense. |
| `life`, `intellect` | heroes | A hero needs both. |
| `keywords` | no | `["Go again"]`, `["Blade Break"]`, … |
| `text` | no | The card's text, shown on the card. One line per paragraph (`\n`); `{r}`, `{p}`, `{d}`, `{h}` and `{i}` draw the resource, power, defense, life and intellect icons. |
| `image` | no | A picture (see [Pictures](#pictures)). |
| `id` | no | Made from the name and pitch (`CUSTOMBIGBONK1`). Set it, in capital letters and digits, to keep a card's id when you rename it. |

Every custom card is in the set `CUSTOM`; leave `set` out.

## Examples

```json
[
  {
    "name": "Big Bonk",
    "types": ["action"],
    "subtypes": ["attack"],
    "classes": ["guardian"],
    "pitch": 1,
    "cost": 2,
    "attack": 7,
    "defense": 3,
    "keywords": ["Go again"],
    "text": "When this hits, draw a card.\nGo again"
  },
  {
    "name": "Duck and Cover",
    "types": ["defense reaction"],
    "classes": ["generic"],
    "pitch": 3,
    "cost": 0,
    "defense": 4,
    "text": "If this defends an attack with 6 or more {p}, gain 1{h}."
  },
  {
    "name": "Lucky Hat",
    "types": ["equipment"],
    "subtypes": ["head"],
    "classes": ["generic"],
    "defense": 1,
    "keywords": ["Blade Break"],
    "text": "Blade Break"
  },
  {
    "name": "Rolling Pin",
    "types": ["weapon"],
    "subtypes": ["club", "2h"],
    "classes": ["guardian"],
    "cost": 2,
    "attack": 3,
    "text": "Once per Turn Action - {r}{r}: Attack"
  },
  {
    "name": "Bun, Baker of Doom",
    "types": ["hero"],
    "classes": ["guardian"],
    "life": 20,
    "intellect": 4,
    "image": "bun.png",
    "text": "Once per Turn Action - {r}: Gain 1{h}. Go again"
  }
]
```

A weapon attacks once a turn for its `cost`, with go again if its keywords say
so.

## Pictures

A card with no `image` is drawn as text: its name, type, text and numbers.

`image` is either a file name in `apps/client/public/custom-cards/`, such as
`"bun.png"`, or a full address, such as `"https://example.com/bun.webp"`.
Pictures about 546 by 762 pixels fit the card best.

## Decks

Custom cards go in a deck as a pasted list. In the lobby open **Decks**,
**Import deck**, **Paste deck list**, pick the format, and paste a list like
this one, filled out to the deck's size:

```text
Hero: Bun, Baker of Doom

1x Rolling Pin
1x Lucky Hat

3x Big Bonk (red)
3x Duck and Cover (blue)
3x Sink Below (red)
```

Real and custom cards mix freely, so a list copied from Fabrary can take a few
custom lines. Write the colour of every card that has a pitch. The usual limits
still apply: 3 copies in Classic Constructed and 2 in Silver Age (none in the
open card pool), and the deck size.

A deck keeps a card by its id. Renaming a card changes its id unless `id` is
set, so paste the deck again after a rename.

## Playing the text

Text beyond the numbers and keywords above does nothing by itself. When a
custom card's text should happen, the players do it by hand with the in-match
admin menu: gain the life, draw the card, and so on.

## Adding a script later

A card can be given real effects like any other card. Add its script to
`packages/cards/src/scripts/custom.ts`, keyed by its name in lower case and
its pitch (`0` when it has none):

```ts
export const custom: Record<string, CardScript> = {
  "big bonk|1": { onHit: (ctx) => ctx.drawCards(ctx.seat, 1) },
};
```

The scripts in `packages/cards/src/scripts/` show how real cards do it, and
`packages/cards/src/__tests__/scenarios/custom-cards.test.ts` shows how to test
one. A script replaces a weapon's ready-made attack, so give a scripted weapon
its `activated` attack too.
