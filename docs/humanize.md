# Humanised drag (opt-in, off by default)

Some drag surfaces ignore a pointer that teleports from A to B: sortable lists, sliders, canvas editors.
With `BCDP_HUMANIZE=1`, `bcdp_drag` walks the pointer between the coordinates the caller gave instead of
jumping, so the page receives intermediate move events.

Code: `src/cast/trajectory.ts` (pure path generator) and the `bcdp_drag` script builder in `src/index.ts`.

## What it is worth — read this before switching it on

**This is not a promise to pass bot detection.** A humanised path changes the *shape and timing* of the
pointer stream. It does not change anything else: the browser is still automated, the CDP session still
looks like a CDP session, no cookies/profiles/fingerprints are touched, and a detector that fingerprints
the client sees what it always saw. Treat `BCDP_HUMANIZE=1` as "this surface needs intermediate moves",
not as "this call is now undetectable". The same sentence is stored in the result via
`humanizeReport()` so it travels with the call rather than living only here.

## How the switch works

| | Default (off) | `BCDP_HUMANIZE=1` |
| --- | --- | --- |
| Script | `page.mouse.drag(points)` — byte-identical to every release before this module | explicit `move` / `down` / interpolated moves / `up` |
| Cost | one CDP drag | N moves per segment (10 by default, 12ms pause) plus the drag |
| Approval | none needed: nothing changed | the **operator** set the variable; there is deliberately no tool argument, so a model cannot turn it on mid-conversation |
| Determinism | — | seeded: same endpoints + same seed ⇒ same path |

The switch is environment-only on purpose. A `humanize: true` parameter would move the decision to the
model, and "the model decided to look more human" is not an approval this product will accept.

## The path itself

- The start point is **not** repeated (the button is already down there) and the end point is **exact** —
  a drag that stops three pixels short drops the item nowhere.
- Progress is eased (`t^0.85`) and monotone: the pointer never travels backwards along the gesture, which
  a drag target reads as a cancelled drag.
- Jitter is perpendicular to the segment, capped at 12% of its length, and **fades to zero** at the end
  (a hand is still deciding at the start and placing at the end).
- Everything is rounded to whole pixels: a fractional `mouse.move` is not a coordinate a page can hit.
- Steps are clamped to 2..60; a nonsensical value falls back to 10 rather than being honoured.

## Tests

`tests/trajectory.test.ts` (13 arms): endpoints, monotone progress, bounded jitter, determinism by seed,
clamping, zero-length safety, integer output, the switch reading exactly one variable, and two wiring
assertions — the default branch still emits the old script, and the tool's **parameter list** contains no
`humanize` key.
