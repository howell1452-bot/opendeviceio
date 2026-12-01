// Strict DXF structural validator (test helper). See dxf-strict.test.ts.
type Pair = [number, string];
interface Rec {
  type: string;
  groups: Pair[];
  line: number;
}

export function records(dxf: string): Rec[] {
  const lines = dxf.split(/\r?\n/);
  const out: Rec[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isInteger(code)) throw new Error(`non-integer group code at line ${i + 1}: ${JSON.stringify(lines[i])}`);
    const value = lines[i + 1];
    if (code === 0) out.push({ type: value.trim(), groups: [], line: i + 1 });
    else out[out.length - 1]?.groups.push([code, value]);
  }
  return out;
}

/** Split a record's groups by subclass marker (100). Key "" = before the first marker. */
export function subclasses(rec: Rec): { name: string; codes: number[] }[] {
  const out: { name: string; codes: number[] }[] = [{ name: "", codes: [] }];
  for (const [c, v] of rec.groups) {
    if (c === 100) out.push({ name: v.trim(), codes: [] });
    else out[out.length - 1].codes.push(c);
  }
  return out;
}

const TEXT_SUB = new Set([10, 20, 30, 40, 1, 50, 41, 51, 7, 71, 72, 11, 21, 31, 39, 210, 220, 230]);
const ATTDEF_SUB = new Set([280, 3, 2, 70, 73, 74, 280]);
const ATTRIB_SUB = new Set([280, 2, 70, 73, 74]);
const INSERT_SUB = new Set([66, 2, 10, 20, 30, 41, 42, 43, 50, 70, 71, 44, 45, 210, 220, 230]);

/** Returns a list of problems; empty means the file passes. */
export function strictDxfProblems(dxf: string): string[] {
  const problems: string[] = [];
  const recs = records(dxf);
  const err = (r: Rec, msg: string) => problems.push(`${r.type} @line ${r.line}: ${msg}`);
  const g = (r: Rec, code: number) => r.groups.find(([c]) => c === code)?.[1];

  if (recs[recs.length - 1]?.type !== "EOF") problems.push("missing EOF");

  // Handles: unique, below $HANDSEED.
  const handles = new Map<string, Rec>();
  let maxHandle = 0;
  for (const r of recs) {
    const h = g(r, 5) ?? (r.type === "DIMSTYLE" ? g(r, 105) : undefined);
    if (["SECTION", "ENDSEC", "EOF", "ENDTAB"].includes(r.type)) continue;
    if (h === undefined) {
      err(r, "missing handle (5)");
      continue;
    }
    if (handles.has(h)) err(r, `duplicate handle ${h}`);
    handles.set(h, r);
    maxHandle = Math.max(maxHandle, parseInt(h, 16));
  }
  const seedIdx = dxf.split(/\r?\n/).findIndex((l) => l.trim() === "$HANDSEED");
  const seed = parseInt(dxf.split(/\r?\n/)[seedIdx + 2] ?? "0", 16);
  if (!(seed > maxHandle)) problems.push(`$HANDSEED ${seed.toString(16)} <= max handle ${maxHandle.toString(16)}`);

  // Owners must exist (330 = 0 allowed for root objects/tables).
  for (const r of recs) {
    const o = g(r, 330);
    if (o !== undefined && o !== "0" && !handles.has(o)) err(r, `owner ${o} does not exist`);
  }

  // Tables.
  const layers = new Map<string, Rec>();
  const ltypes = new Set<string>();
  const styles = new Set<string>();
  const blockRecords = new Set<string>();
  for (const r of recs) {
    const name = g(r, 2)?.trim().toUpperCase();
    if (r.type === "LAYER" && name !== undefined) {
      layers.set(name, r);
      const color = Math.abs(Number(g(r, 62)));
      if (!(color >= 1 && color <= 255)) err(r, `layer ${name} colour ${g(r, 62)} not 1..255`);
      const lw = Number(g(r, 370) ?? "-3");
      const okLw = [-3, -2, -1, 0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
      if (!okLw.includes(lw)) err(r, `layer lineweight ${lw} not allowed`);
    }
    if (r.type === "LTYPE" && name !== undefined) ltypes.add(name);
    if (r.type === "STYLE" && name !== undefined) styles.add(name);
    if (r.type === "BLOCK_RECORD" && name !== undefined) blockRecords.add(name);
  }
  for (const [name, r] of layers) {
    const lt = g(r, 6)?.trim().toUpperCase();
    if (lt && !ltypes.has(lt)) err(r, `layer ${name} linetype ${lt} not in LTYPE table`);
  }

  // Blocks.
  const blockNames = new Set<string>();
  for (const r of recs.filter((x) => x.type === "BLOCK")) {
    const name = (g(r, 2) ?? "").trim();
    const up = name.toUpperCase();
    if (blockNames.has(up)) err(r, `duplicate block ${name}`);
    blockNames.add(up);
    if (!blockRecords.has(up)) err(r, `block ${name} has no BLOCK_RECORD`);
    if (!name.startsWith("*") && /[<>/\\":;?*|,=`]/.test(name)) err(r, `illegal block name ${name}`);
  }

  // Entities.
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    const layer = g(r, 8);
    if (layer !== undefined && !["BLOCK", "ENDBLK", "SEQEND"].includes(r.type) && !layers.has(layer.trim().toUpperCase())) {
      err(r, `layer ${layer} not in LAYER table`);
    }
    const color = g(r, 62);
    if (color !== undefined && r.type !== "LAYER" && !(Number(color) >= 0 && Number(color) <= 256)) err(r, `colour ${color}`);
    const style = g(r, 7);
    if (style !== undefined && ["TEXT", "ATTDEF", "ATTRIB"].includes(r.type) && !styles.has(style.trim().toUpperCase())) {
      err(r, `text style ${style} not in STYLE table`);
    }
    for (const [c, v] of r.groups) {
      if (c === 1 && /[\r\n]/.test(v)) err(r, "newline in text value");
      if (c >= 10 && c <= 59 && !Number.isFinite(Number(v))) err(r, `non-numeric ${c}=${v}`);
    }

    if (r.type === "ATTDEF" || r.type === "ATTRIB") {
      const subs = subclasses(r);
      const names = subs.map((s) => s.name).filter(Boolean);
      const want = r.type === "ATTDEF" ? "AcDbAttributeDefinition" : "AcDbAttribute";
      if (names.join(",") !== `AcDbEntity,AcDbText,${want}`) err(r, `subclass order ${names.join(",")}`);
      const text = subs.find((s) => s.name === "AcDbText");
      for (const c of text?.codes ?? []) if (!TEXT_SUB.has(c)) err(r, `group ${c} not allowed in AcDbText`);
      const attr = subs.find((s) => s.name === want);
      const allowed = r.type === "ATTDEF" ? ATTDEF_SUB : ATTRIB_SUB;
      for (const c of attr?.codes ?? []) if (!allowed.has(c)) err(r, `group ${c} not allowed in ${want}`);
      if (!(g(r, 2) ?? "").trim()) err(r, "empty tag (2)");
      if (/\s/.test((g(r, 2) ?? "").trim())) err(r, "tag contains whitespace");
      if (g(r, 70) === undefined) err(r, "missing flags (70)");
      if (g(r, 40) === undefined || !(Number(g(r, 40)) > 0)) err(r, "missing/invalid height (40)");
      const h = Number(g(r, 72) ?? "0");
      if (h !== 0 && g(r, 11) === undefined) err(r, "justified text without second alignment point (11)");
    }

    if (r.type === "INSERT") {
      const subs = subclasses(r);
      const ref = subs.find((s) => s.name === "AcDbBlockReference");
      if (!ref) err(r, "missing AcDbBlockReference");
      for (const c of ref?.codes ?? []) if (!INSERT_SUB.has(c)) err(r, `group ${c} not allowed in INSERT`);
      const name = (g(r, 2) ?? "").trim().toUpperCase();
      if (!blockNames.has(name)) err(r, `INSERT of undefined block ${name}`);
      if (g(r, 66) === "1") {
        if (ref && ref.codes[0] !== 66) err(r, "66 should lead AcDbBlockReference");
        let j = i + 1;
        while (recs[j]?.type === "ATTRIB") j++;
        if (j === i + 1) err(r, "66=1 but no ATTRIB follows");
        if (recs[j]?.type !== "SEQEND") err(r, `ATTRIB run not closed by SEQEND (got ${recs[j]?.type})`);
        else if (g(recs[j], 330) !== g(r, 5)) err(recs[j], "SEQEND owner is not the INSERT");
      }
    }
    if (r.type === "ATTRIB") {
      let j = i - 1;
      while (recs[j]?.type === "ATTRIB") j--;
      if (recs[j]?.type !== "INSERT" || g(recs[j], 66) !== "1") err(r, "ATTRIB not attached to an INSERT with 66=1");
    }
    if (r.type === "SEQEND" && recs[i - 1]?.type !== "ATTRIB" && recs[i - 1]?.type !== "VERTEX") err(r, "stray SEQEND");
  }
  return problems;
}

