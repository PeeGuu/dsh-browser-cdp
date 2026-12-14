// pick-contract-doc.test.ts -- the pick contract, the code and the other layer's document must agree.
//
// WHY A DOC TEST. G-16's complaint is that the two layers describe the same point-inspection surface
// differently; G-03's half-fill is a REFERENCE from the result to a document. Both live or die on the
// document matching the code: a reference to a page whose table drifted from `PICK_RESULT_FIELDS` is
// worse than no reference, because it is believed. So this file reads the code's table, reads the two
// documents, and compares them field for field.
//
// It also pins the ONE property the half-fill promised: the result carries the id, and the id is the one
// the document is written under. Add a field to `PickElement` without adding a row and this is red.
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  PICK_DESKTOP_PARITY,
  PICK_FAILURE_FIELDS,
  PICK_RESULT_FIELDS,
  PICK_RESULT_SCHEMA_DOC,
  PICK_RESULT_SCHEMA_REF,
  pickSchemaReference,
} from '../src/worker/pick-result-schema.ts'

const docPath = (rel: string) => fileURLToPath(new URL(`../${rel}`, import.meta.url))
const doc = (rel: string) => readFileSync(docPath(rel), 'utf8')
const PICK_DOC = doc(PICK_RESULT_SCHEMA_DOC)
// The desktop side of the parity table lives in a SIBLING checkout
// (`mine-dsh-plugins/dsh-windows-parallel-mcp`). A single-repo CI run has no sibling,
// so that half of the check is skipped there (vitest reports it, it is not silent);
// the pick-doc half still runs everywhere.
const DESKTOP_DOC_PATH = docPath('../dsh-windows-parallel-mcp/docs/handoff-contract.md')
const HAS_DESKTOP_DOC = existsSync(DESKTOP_DOC_PATH)
const DESKTOP_DOC = HAS_DESKTOP_DOC ? readFileSync(DESKTOP_DOC_PATH, 'utf8') : ''
const PICK_CHANNEL = doc('src/worker/pick-channel.ts')

/** The first cell of every markdown table row, unbackticked. */
function firstColumn(text: string, header: string): string[] {
  const lines = text.split('\n')
  const start = lines.findIndex((l) => l.includes(header))
  if (start < 0) return []
  const out: string[] = []
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i].trim()
    if (!line.startsWith('|')) break
    if (/^\|\s*-+/.test(line)) continue
    const cell = line.split('|')[1]?.trim() ?? ''
    // Strip the code spans AND the emphasis used for a deliberate absence (*(none)*), so the cell
    // compares as the words a reader sees.
    out.push(cell.replace(/`/g, '').replace(/\*/g, '').trim())
  }
  return out
}

describe('the reference', () => {
  it('names this document, and the document names the reference', () => {
    expect(PICK_RESULT_SCHEMA_REF).toBe('bcdp-pick-result/1')
    expect(PICK_DOC).toContain(PICK_RESULT_SCHEMA_REF)
    expect(pickSchemaReference()).toEqual({ ref: PICK_RESULT_SCHEMA_REF, doc: PICK_RESULT_SCHEMA_DOC, fields: PICK_RESULT_FIELDS.length })
  })

  it('is attached to every pick result the channel builds', () => {
    // One construction site is the guarantee: a second one that forgot the field would be a result the
    // document does not describe.
    expect(PICK_CHANNEL).toContain('schemaRef: PICK_RESULT_SCHEMA_REF')
    expect(PICK_CHANNEL.match(/const element: PickElement = \{/g)).toHaveLength(1)
  })
})

describe('the success table', () => {
  it('lists exactly the code\'s fields, in the same order', () => {
    const documented = firstColumn(PICK_DOC, '| Field | Type | Null? | Meaning |')
    expect(documented).toEqual(PICK_RESULT_FIELDS.map((f) => f.name))
  })

  it('marks the nullable fields as nullable, so "absent" and "null" do not collapse', () => {
    const rows = PICK_DOC.split('\n').filter((l) => /^\|\s*`/.test(l.trim()))
    for (const f of PICK_RESULT_FIELDS) {
      const row = rows.find((l) => l.includes(`\`${f.name}\``))
      expect(row, `${f.name} has no row`).toBeTruthy()
      if (f.nullable) expect(row, `${f.name} must be marked nullable`).toContain('null')
    }
  })
})

describe('the failure table', () => {
  it('lists exactly the code\'s three fields', () => {
    const documented = firstColumn(PICK_DOC, '| Field | Type | Null? | Meaning |')
    // Two tables on the page share that header; the second one is the failure side.
    const header = '| Field | Type | Null? | Meaning |'
    const idx = PICK_DOC.lastIndexOf(header)
    const tail = PICK_DOC.slice(idx)
    const failureRows = firstColumn(tail, header)
    expect(failureRows).toEqual(PICK_FAILURE_FIELDS.map((f) => f.name))
  })
})

// Backticks are presentation, not content: the code's strings carry none, so the docs are compared with
// the code spans stripped. Comparing raw text would fail on a cosmetic edit and pass on a real rename.
const plain = (text: string) => text.replace(/`/g, '')

describe.skipIf(!HAS_DESKTOP_DOC)('the parity table (G-16)', () => {
  it('every counterpart named in the code appears in BOTH documents', () => {
    for (const row of PICK_DESKTOP_PARITY) {
      expect(plain(PICK_DOC), `browser doc is missing ${row.desktop}`).toContain(row.desktop)
      expect(plain(DESKTOP_DOC), `desktop doc is missing ${row.desktop}`).toContain(row.desktop)
      expect(plain(DESKTOP_DOC), `desktop doc is missing ${row.pick}`).toContain(row.pick)
    }
  })

  it('the two tables have the same number of rows', () => {
    const browser = firstColumn(plain(PICK_DOC), '| This side | Desktop side (wpm_preview) | Note |')
    const desktop = firstColumn(plain(DESKTOP_DOC), '| Desktop side (wpm_preview) | Browser side (pick result) | Note |')
    expect(browser).toHaveLength(PICK_DESKTOP_PARITY.length)
    // The desktop document flips the columns: its first cell is the desktop field.
    expect(desktop).toHaveLength(PICK_DESKTOP_PARITY.length)
    expect(desktop).toEqual(PICK_DESKTOP_PARITY.map((r) => r.desktop))
  })

  it('says what the table does NOT claim', () => {
    // A parity table that reads as "the two are interchangeable" would be the more expensive mistake.
    expect(PICK_DOC).toMatch(/not identical|not interchangeable|the difference, not the coverage/i)
    expect(DESKTOP_DOC).toMatch(/NOT claim|not claim/i)
  })
})
