# The pick result contract (`bcdp-pick-result/1`)

What a pick from the observation panel returns, and how it lines up with the desktop plugin's
`wpm_preview`. Written because the two layers answer the same question — *what is at this point?* — and a
reader moving between them should not have to reverse-engineer the difference.

The authoritative field list lives in code: `src/worker/pick-result-schema.ts`
(`PICK_RESULT_FIELDS`). This page prints the same rows, and `tests/pick-contract-doc.test.ts` fails when
the two disagree — a document that drifts from the code is worse than no document, because it is
believed.

## Why a reference and not a new channel (G-03)

The structured shape already exists (`PickElement` in `src/worker/pick-channel.ts`, delivered through
`onPick` / `onAction`). What was missing was a *name* for it that a document could point at. So the
result now carries `schemaRef: "bcdp-pick-result/1"`, and this page is what that id resolves to. No new
event stream, no second input path, no new permission surface.

## Success shape

| Field | Type | Null? | Meaning |
| --- | --- | --- | --- |
| `backendNodeId` | number | no | the CDP identity of the node; stable for the life of the document |
| `tag` | string | no | lower-case tag name as the DOM reports it |
| `id` | string | no | the DOM `id` attribute, empty string when the element has none |
| `role` | string | no | ARIA role resolved from the accessibility tree, not guessed from the tag |
| `name` | string | no | accessible name; falls back to the element text when the attributes carry none |
| `keyboardFocusable` | boolean | no | whether the element can take keyboard focus — the difference between "type here" and "click here" |
| `rect` | object \| null | **yes** | VIEWPORT-space box (scroll already subtracted); null when the element has no layout box |
| `documentRect` | object \| null | **yes** | document-space box, kept for diagnostics; same nullability as `rect` |
| `describe` | string | no | the one-line human description the panel shows; never parsed by a caller |
| `source.endpoint` | string | no | CDP connection origin the page belongs to, so the element can be found again |
| `source.targetId` | string | no | the CDP target the element lives in |
| `source.pageUrl` | string | no | the page URL at pick time (best effort: empty when metadata was unavailable) |
| `source.pageTitle` | string | no | the page title at pick time (same best-effort rule) |
| `schemaRef` | string | no | **this** contract: the id resolved by this page |

## Failure shape

A pick never returns a bare string. It lands in exactly one of five classes (`connection`, `target`,
`arming`, `hit`, `describe`) and always names a code inside it:

| Field | Type | Null? | Meaning |
| --- | --- | --- | --- |
| `errorClass` | `connection \| target \| arming \| hit \| describe \| unknown` | no | class-level reason the panel can show without a raw CDP code |
| `code` | string | no | the specific code inside that class; verbatim, never renumbered |
| `message` | string | no | one sentence a reader can act on |

## Parity with `wpm_preview` (G-16)

The desktop plugin answers the same question for a native window. Same field names appear in
`WPM/docs/handoff-contract.md`; a row with no counterpart says so.

| This side | Desktop side (`wpm_preview`) | Note |
| --- | --- | --- |
| `backendNodeId` | `automationId` (when the app provides one) | identity: the DOM mints a numeric id, the automation tree offers one only when the app does — otherwise the desktop side falls back to `name` |
| `role` | `controlType` | same question, different vocabulary (ARIA role vs UIA control type) |
| `name` | `name` | the accessible name on both sides |
| `rect` | `rect` (left/top/right/bottom) | the pick side reports x/y/width/height, the desktop side edges; both are pixels relative to their own space |
| `keyboardFocusable` | `patterns` (focusable subset) | the pick side answers with a boolean, the desktop side with the UIA pattern set that implies it |
| `describe` | *(none)* | no counterpart: the desktop side returns structured fields and lets the model phrase it |
| `errorClass` | refusal code | the pick side groups codes into five classes, the desktop side keeps one flat vocabulary — the grouping is the difference, not the coverage |

## What is deliberately not here

- **No coordinates without an element.** A pick either resolves a described node or reports a classified
  failure; there is no "just the point" form, because a coordinate that names nothing is how a click
  lands on the wrong control.
- **No element text beyond `describe`.** The page's content is untrusted data; `describe` is for a human
  to read, not for a caller to parse.
