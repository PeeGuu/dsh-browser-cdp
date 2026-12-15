// pick-result-schema.ts -- the shape a pick resolves to, written down where a document can cite it.
//
// WHY A SCHEMA REFERENCE AND NOT A NEW CHANNEL (G-03, half-fill). The gap says "pick-to-input is
// one-way: nothing structured comes back". The temptation is a new event stream from the panel to the
// model; that would be a second input path with its own permissions, its own ordering and its own way to
// be wrong -- for a fact the model can already read when it asks. The structured shape DOES exist
// (`PickElement` in pick-channel.ts, delivered through `onPick`/`onAction`); what was missing is a name
// for it that a document can point at. So the half-fill is a REFERENCE: the result says which contract
// it satisfies, and a doc test can check the result against that contract.
//
// WHY THE FIELD LIST IS CODE AND NOT PROSE. G-16's complaint is that the browser and desktop halves
// describe their point-inspection surfaces differently. A prose table in two repositories is exactly the
// thing that drifts; so the table is exported here, both documents CITE it, and a test compares the docs
// against this list. If someone adds a field to `PickElement` and forgets the docs, the test is red --
// not "the doc is now slightly wrong".
//
// The reference is a stable STRING, not a URL: docs move, and a result that points at a page which no
// longer exists is worse than one that names a contract by id.

/** The id a pick result cites. Stable: a reader can grep for it in either repository's docs. */
export const PICK_RESULT_SCHEMA_REF = 'bcdp-pick-result/1'

/** Where the contract is written, relative to the package root (so a moved checkout still resolves it). */
export const PICK_RESULT_SCHEMA_DOC = 'docs/pick-contract.md'

/** One field of the result. `nullable` is spelled out because "absent" and "present but null" are
 *  different answers for a client, and the picker can legitimately produce `rect: null`. */
export interface PickField {
  name: string
  type: string
  nullable: boolean
  /** What the field means, in one line a reader can act on. */
  note: string
}

/** The success shape, field for field -- `PickElement` as pick-channel.ts builds it. */
export const PICK_RESULT_FIELDS: readonly PickField[] = [
  { name: 'backendNodeId', type: 'number', nullable: false, note: 'the CDP identity of the node; stable for the life of the document' },
  { name: 'tag', type: 'string', nullable: false, note: 'lower-case tag name as the DOM reports it' },
  { name: 'id', type: 'string', nullable: false, note: 'the DOM id attribute, empty string when the element has none' },
  { name: 'role', type: 'string', nullable: false, note: 'ARIA role resolved from the accessibility tree, not guessed from the tag' },
  { name: 'name', type: 'string', nullable: false, note: 'accessible name; falls back to the element text when the attributes carry none' },
  { name: 'keyboardFocusable', type: 'boolean', nullable: false, note: 'whether the element can take keyboard focus -- the difference between "type here" and "click here"' },
  { name: 'rect', type: 'object | null', nullable: true, note: 'VIEWPORT-space box (scroll already subtracted); null when the element has no layout box' },
  { name: 'documentRect', type: 'object | null', nullable: true, note: 'document-space box, kept for diagnostics; same nullability as rect' },
  { name: 'describe', type: 'string', nullable: false, note: 'the one-line human description the panel shows; never parsed by a caller' },
  { name: 'source.endpoint', type: 'string', nullable: false, note: 'CDP connection origin the page belongs to, so the element can be found again' },
  { name: 'source.targetId', type: 'string', nullable: false, note: 'the CDP target the element lives in' },
  { name: 'source.pageUrl', type: 'string', nullable: false, note: 'the page URL at pick time (best effort: empty when metadata was unavailable)' },
  { name: 'source.pageTitle', type: 'string', nullable: false, note: 'the page title at pick time (same best-effort rule)' },
  { name: 'schemaRef', type: 'string', nullable: false, note: 'THIS contract: the id a reader resolves through docs/pick-contract.md' },
]

/** The failure side. A pick never returns a bare string: it returns one of the five classes. */
export const PICK_FAILURE_FIELDS: readonly PickField[] = [
  { name: 'errorClass', type: 'connection | target | arming | hit | describe | unknown', nullable: false, note: 'class-level reason the panel can show without a raw CDP code' },
  { name: 'code', type: 'string', nullable: false, note: 'the specific code inside that class; verbatim, never renumbered' },
  { name: 'message', type: 'string', nullable: false, note: 'one sentence a reader can act on' },
]

/**
 * THE PARITY TABLE (G-16). The desktop half's `wpm_preview` answers the same question for a native
 * window: "what is at this point?". The shapes are not identical -- one describes a DOM node, the other
 * an automation element -- but every field of one has a named counterpart, so a reader switching layers
 * knows which field to look at. A row with no counterpart says so, with the reason.
 */
export interface ParityRow {
  pick: string
  desktop: string
  note: string
}

export const PICK_DESKTOP_PARITY: readonly ParityRow[] = [
  { pick: 'backendNodeId', desktop: 'automationId (when the app provides one)', note: 'identity: the DOM mints a numeric id, the automation tree offers one only when the app does -- otherwise the desktop side falls back to name' },
  { pick: 'role', desktop: 'controlType', note: 'same question (what kind of control), different vocabulary (ARIA role vs UIA control type)' },
  { pick: 'name', desktop: 'name', note: 'the accessible name on both sides' },
  { pick: 'rect', desktop: 'rect (left/top/right/bottom)', note: 'the pick side reports x/y/width/height, the desktop side edges; both are pixels relative to their own space' },
  { pick: 'keyboardFocusable', desktop: 'patterns (focusable subset)', note: 'the pick side answers with a boolean, the desktop side with the UIA pattern set that implies it' },
  { pick: 'describe', desktop: '(none)', note: 'no counterpart: the desktop side returns structured fields and lets the model phrase it' },
  { pick: 'errorClass', desktop: 'refusal code', note: 'the pick side groups codes into five classes, the desktop side keeps one flat vocabulary -- the grouping is the difference, not the coverage' },
]

/** The reference a result carries: the id and where it resolves. */
export function pickSchemaReference(): {
  ref: string
  doc: string
  fields: number
} {
  return { ref: PICK_RESULT_SCHEMA_REF, doc: PICK_RESULT_SCHEMA_DOC, fields: PICK_RESULT_FIELDS.length }
}
