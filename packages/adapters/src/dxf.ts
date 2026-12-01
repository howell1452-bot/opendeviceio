// AutoCAD DXF adapter (target "dxf", .dxf).
//
// Thin renderer over the host-agnostic DrawProgram (src/drawops.ts): the block
// layout lives there (single source for DXF + the native add-ins), and this file
// only translates DrawOps into DXF entities, attaches ATTDEF/ATTRIB metadata,
// and arranges the per-device blocks in a row. Produced by @tarikjabiri/dxf
// (a real writer; declares AutoCAD 2013 / AC1027, which 2018 opens natively).
//
// Text: we never use the writer's justification options — it omits the required
// second alignment point (11/21), so AutoCAD ignores 10/20 and stacks justified
// text at the origin. Instead we place every TEXT with default left/baseline
// justification and compute x (left/center/right) + baseline y ourselves, using
// the same CHAR_W as the layout so truncation and sizing agree.
// Attribute text is the exception: we pass secondAlignmentPoint so header and
// footer fields (SYSTEM_ID, LOCATION, etc.) honour left/right/center alignment.

import {
  DxfWriter,
  point3d,
  Units,
  BlockFlags,
  TextHorizontalAlignment,
  TextVerticalAlignment,
  type DxfBlock,
  type Insert
} from "@tarikjabiri/dxf";

import type { OdioDevice } from "@opendeviceio/sdk";
import type { Adapter, AdapterResult } from "./types.js";
import {
  buildDevicePrograms,
  truncateToWidth,
  textWidth,
  type DrawProgram,
  type DrawOp,
  LAYER_BODY,
  LAYER_PIN,
  LAYER_TEXT,
  LAYER_ATTR,
  LAYER_CONN_TYPE
} from "./drawops.js";

/** ACI 256 = ByLayer. Colour lives on the layer, not the entity. */
export const COLOR_BYLAYER = 256;

/**
 * Named layers and their default colours (easy to change here).
 * ACI 3 = green (body + pins); ACI 7 = white/black default (text).
 */
export const DXF_LAYERS: { name: string; color: number }[] = [
  { name: LAYER_BODY, color: 3 },
  { name: LAYER_PIN, color: 3 },
  { name: LAYER_TEXT, color: 7 },
  { name: LAYER_ATTR, color: 7 },
  { name: LAYER_CONN_TYPE, color: 7 }
];

function byLayer(layerName: string): { layerName: string; colorNumber: number } {
  return { layerName, colorNumber: COLOR_BYLAYER };
}

const ACAD_VERSION = "AC1027"; // AutoCAD 2013 interchange; 2018 opens it natively.
const BLOCK_GAP = 40; // horizontal gap between device blocks in a row (mm)
const STUB_MARGIN = 80; // model-space margin (mm) for stubs/labels in the extents

/**
 * Attribute flags (DXF group 70) on ATTDEF/ATTRIB:
 *   1 = invisible (Properties / ATTEDIT still show it; the drawing does not)
 *   2 = constant (no per-INSERT ATTRIB; we do not use this)
 *   4 = verification
 *   8 = preset (skip the insert prompt; value is already filled in)
 */
const FLAG_INVISIBLE = 1;
const FLAG_PRESET = 8;

/** One block attribute: ATTDEF in the block, ATTRIB on each INSERT. */
export interface DxfBlockAttribute {
  tag: string;
  prompt: string;
  value: string;
  visible: boolean;
  preset: boolean;
  x?: number;
  y?: number;
  h?: number;
  align?: "left" | "center" | "right";
}

/** Group-70 flags for an attribute definition. */
export function attributeFlags(attr: Pick<DxfBlockAttribute, "visible" | "preset">): number {
  return (attr.visible ? 0 : FLAG_INVISIBLE) | (attr.preset ? FLAG_PRESET : 0);
}

/**
 * Map the DrawProgram fields (header / footer / invisible notes) onto DXF
 * attributes, sanitising values. Positions are in block coordinates.
 */
export function deviceAttributes(program: DrawProgram): DxfBlockAttribute[] {
  const fields = program.fields ?? [];
  return fields.map((f) => ({
    tag: f.tag,
    prompt: f.prompt,
    value: dxfText(f.value),
    visible: f.visible,
    preset: f.preset,
    x: f.x,
    y: f.valign === "middle" ? f.y - f.h * 0.36 : f.y,
    h: f.h,
    align: f.align
  }));
}

/** Lowest attribute baseline (mm, block space) — used for drawing extents. */
export function attributesBottomY(attributes: DxfBlockAttribute[]): number {
  if (attributes.length === 0) return 0;
  return Math.min(...attributes.map((a) => a.y ?? 0));
}

/** Slugify into a DXF-safe block-name fragment (uppercased, no spaces). */
function blockName(value: string): string {
  const s = value.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return s.length > 0 ? s : "DEVICE";
}

/** Sanitise text for a DXF TEXT / ATTRIB value: map non-ASCII separators to ASCII, drop the
 * rest, collapse whitespace, cap length. */
function dxfText(value: string): string {
  const clean = value
    .replace(/[·•]/g, "-")
    .replace(/[—–]/g, "-")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > 64 ? `${clean.slice(0, 61)}...` : clean;
}

/** Sharp or rounded rectangle (4 lines + 4 arcs; addArc takes degrees). */
function addRoundedRect(
  block: DxfBlock,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  layer: string
): void {
  const rad = Math.min(Math.max(0, r), w / 2, h / 2);
  const opt = byLayer(layer);
  if (rad <= 0) {
    block.addRectangle({ x, y: y + h }, { x: x + w, y }, opt);
    return;
  }
  block.addLine(point3d(x + rad, y, 0), point3d(x + w - rad, y, 0), opt);
  block.addArc(point3d(x + w - rad, y + rad, 0), rad, 270, 360, opt);
  block.addLine(point3d(x + w, y + rad, 0), point3d(x + w, y + h - rad, 0), opt);
  block.addArc(point3d(x + w - rad, y + h - rad, 0), rad, 0, 90, opt);
  block.addLine(point3d(x + w - rad, y + h, 0), point3d(x + rad, y + h, 0), opt);
  block.addArc(point3d(x + rad, y + h - rad, 0), rad, 90, 180, opt);
  block.addLine(point3d(x, y + h - rad, 0), point3d(x, y + rad, 0), opt);
  block.addArc(point3d(x + rad, y + rad, 0), rad, 180, 270, opt);
}

/** Render one DrawOp into a DXF block at the block's local origin. */
function renderOp(block: DxfBlock, op: DrawOp): void {
  switch (op.op) {
    case "rect":
      addRoundedRect(block, op.x, op.y, op.w, op.h, op.cornerRadius ?? 0, op.layer);
      return;
    case "line":
      block.addLine(point3d(op.x1, op.y1, 0), point3d(op.x2, op.y2, 0), byLayer(op.layer));
      return;
    case "circle":
      block.addCircle(point3d(op.x, op.y, 0), op.r, byLayer(op.layer));
      return;
    case "connection":
      // DXF has no connection-point primitive; the stub line + terminal circle
      // already mark it. (Visio/InDesign add-ins use this op.)
      return;
    case "text": {
      // Tagged text is backed by an ATTDEF/ATTRIB at the same position.
      if (op.tag) return;
      let s = dxfText(op.value);
      if (op.maxWidth !== undefined) s = truncateToWidth(s, op.h, op.maxWidth);
      let tx = op.x;
      if (op.align === "center") tx = op.x - textWidth(s, op.h) / 2;
      else if (op.align === "right") tx = op.x - textWidth(s, op.h);
      const ty = op.valign === "middle" ? op.y - op.h * 0.36 : op.y;
      block.addText(point3d(tx, ty, 0), op.h, s, byLayer(op.layer));
      return;
    }
  }
}

/** ATTDEF/ATTRIB justification. Right/center need the second alignment point (11/21). */
function attrTextOptions(a: DxfBlockAttribute) {
  const x = a.x ?? 0;
  const y = a.y ?? 0;
  const align =
    a.align === "center"
      ? TextHorizontalAlignment.Center
      : a.align === "right"
        ? TextHorizontalAlignment.Right
        : TextHorizontalAlignment.Left;
  return {
    ...byLayer(LAYER_ATTR),
    horizontalAlignment: align,
    verticalAlignment: TextVerticalAlignment.BaseLine,
    secondAlignmentPoint: point3d(x, y, 0)
  };
}

function addBlockAttdefs(block: DxfBlock, attributes: DxfBlockAttribute[]): void {
  block.flags = BlockFlags.HasNonConstantAttribute;
  for (const a of attributes) {
    block.addAttdef(point3d(a.x ?? 0, a.y ?? 0, 0), a.h ?? 2.8, a.tag, a.value, attrTextOptions(a));
  }
}

/**
 * @tarikjabiri/dxf 2.8.9 appends a SEQEND after every addAttrib call. AutoCAD
 * expects INSERT (66=1) + ATTRIB* + a single SEQEND. Drop the extra SEQENDs
 * that sit immediately before another ATTRIB.
 */
function collapseAttribSeqEnds(entities: { type: string }[]): void {
  let i = 0;
  while (i < entities.length - 1) {
    if (entities[i].type === "SEQEND" && entities[i + 1].type === "ATTRIB") {
      entities.splice(i, 1);
      continue;
    }
    i++;
  }
}

/**
 * @tarikjabiri/dxf hardcodes ATTDEF group 3 (prompt) to "" and group 70
 * (flags) to 0 on both ATTDEF and ATTRIB. Walk the written records and patch
 * them from the attribute specs, keyed by tag (group 2).
 */
export function patchAttributeRecords(dxf: string, attributes: DxfBlockAttribute[]): string {
  const byTag = new Map(attributes.map((a) => [a.tag, a]));
  const nl = dxf.includes("\r\n") ? "\r\n" : "\n";
  const lines = dxf.split(/\r?\n/);
  let entity: string | null = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    const value = lines[i + 1];
    if (code === "0") {
      entity = value.trim();
      continue;
    }
    if ((entity !== "ATTDEF" && entity !== "ATTRIB") || code !== "2") continue;
    const spec = byTag.get(value.trim());
    if (!spec) continue;
    const flags = String(attributeFlags(spec));
    if (entity === "ATTDEF") {
      for (let j = i - 2; j >= 0 && lines[j].trim() !== "0"; j -= 2) {
        if (lines[j].trim() === "3") {
          lines[j + 1] = spec.prompt;
          break;
        }
      }
    }
    for (let j = i + 2; j + 1 < lines.length && lines[j].trim() !== "0"; j += 2) {
      if (lines[j].trim() === "70") {
        lines[j + 1] = flags;
        break;
      }
    }
  }
  return lines.join(nl);
}

type DxfPair = [code: string, value: string];

/** Split a DXF string into its records: each record starts at a group-0 pair. */
function dxfRecords(dxf: string): { pairs: DxfPair[][]; nl: string; trailing: string } {
  const nl = dxf.includes("\r\n") ? "\r\n" : "\n";
  const lines = dxf.split(/\r?\n/);
  const records: DxfPair[][] = [];
  let i = 0;
  for (; i + 1 < lines.length; i += 2) {
    const pair: DxfPair = [lines[i], lines[i + 1]];
    if (pair[0].trim() === "0" || records.length === 0) records.push([pair]);
    else records[records.length - 1].push(pair);
  }
  return { pairs: records, nl, trailing: lines.slice(i).join(nl) };
}

function joinRecords(records: DxfPair[][], nl: string, trailing: string): string {
  const out: string[] = [];
  for (const r of records) for (const [c, v] of r) out.push(c, v);
  if (trailing.length > 0 || out.length === 0) out.push(trailing);
  return out.join(nl);
}

/** Group code as the writer emits it (no padding). */
function gc(code: number): string {
  return String(code);
}

/**
 * Rewrite ATTDEF / ATTRIB records into the layout AutoCAD's strict DXF reader
 * expects (the same layout ezdxf and AutoCAD itself write):
 *
 *   AcDbText:                  10 20 30 40 1 [50 41 51] 7 [72 11 21 31]
 *   AcDbAttributeDefinition:   3 2 70 [74]            (ATTDEF)
 *   AcDbAttribute:             2 70 [74]              (ATTRIB)
 *
 * @tarikjabiri/dxf 2.8.9 writes the TEXT vertical alignment (group 73) inside
 * the AcDbText subclass of ATTDEF/ATTRIB. In an attribute, 73 is the
 * (unused) field length and belongs to the attribute subclass, and vertical
 * alignment is 74. AutoCAD rejects the misplaced group ("press ENTER to
 * continue", drawing discarded); ezdxf, LibreDWG and ODA accept it silently.
 *
 * INSERT is normalised too: 66 (attributes follow) first in AcDbBlockReference,
 * and the MINSERT-only defaults (70/71/44/45) dropped.
 */
export function canonicalizeDxfEntities(dxf: string): string {
  const { pairs: records, nl, trailing } = dxfRecords(dxf);
  for (let r = 0; r < records.length; r++) {
    const rec = records[r];
    const type = rec[0][1].trim();
    if (type === "ATTDEF" || type === "ATTRIB") records[r] = canonicalAttribute(rec, type);
    else if (type === "INSERT") records[r] = canonicalInsert(rec);
  }
  return joinRecords(records, nl, trailing);
}

function splitAtSubclass(rec: DxfPair[], marker: string): [DxfPair[], DxfPair[]] | null {
  const idx = rec.findIndex(([c, v]) => c.trim() === "100" && v.trim() === marker);
  return idx < 0 ? null : [rec.slice(0, idx), rec.slice(idx + 1)];
}

function canonicalAttribute(rec: DxfPair[], type: "ATTDEF" | "ATTRIB"): DxfPair[] {
  const split = splitAtSubclass(rec, "AcDbText");
  if (!split) return rec;
  const [head, body] = split;
  const g = new Map<string, string>();
  for (const [c, v] of body) {
    const k = c.trim();
    if (k === "100") continue;
    if (!g.has(k)) g.set(k, v);
  }
  const out: DxfPair[] = [...head, [gc(100), "AcDbText"]];
  const put = (code: number) => {
    const v = g.get(String(code));
    if (v !== undefined) out.push([gc(code), v]);
  };
  put(10);
  put(20);
  put(30);
  put(40);
  out.push([gc(1), g.get("1") ?? ""]);
  for (const code of [50, 41, 51, 7]) put(code);
  const h = Number(g.get("72") ?? "0");
  const v = Number(g.get("73") ?? g.get("74") ?? "0");
  if (h !== 0 || v !== 0) {
    if (h !== 0) out.push([gc(72), String(h)]);
    // Second alignment point: required whenever the text is not left/baseline.
    out.push([gc(11), g.get("11") ?? g.get("10") ?? "0"]);
    out.push([gc(21), g.get("21") ?? g.get("20") ?? "0"]);
    out.push([gc(31), g.get("31") ?? g.get("30") ?? "0"]);
  }
  if (type === "ATTDEF") {
    out.push([gc(100), "AcDbAttributeDefinition"]);
    out.push([gc(3), g.get("3") ?? ""]);
  } else {
    out.push([gc(100), "AcDbAttribute"]);
  }
  out.push([gc(2), g.get("2") ?? ""]);
  out.push([gc(70), g.get("70") ?? "0"]);
  if (v !== 0) out.push([gc(74), String(v)]);
  return out;
}

function canonicalInsert(rec: DxfPair[]): DxfPair[] {
  const split = splitAtSubclass(rec, "AcDbBlockReference");
  if (!split) return rec;
  const [head, body] = split;
  const g = new Map<string, string>();
  for (const [c, v] of body) if (!g.has(c.trim())) g.set(c.trim(), v);
  const out: DxfPair[] = [...head, [gc(100), "AcDbBlockReference"]];
  if (g.get("66")?.trim() === "1") out.push([gc(66), "1"]);
  for (const code of [2, 10, 20, 30, 41, 42, 43, 50]) {
    const v = g.get(String(code));
    if (v !== undefined) out.push([gc(code), v]);
  }
  // MINSERT column/row data only when it is not the single-insert default.
  const cols = g.get("70")?.trim() ?? "1";
  const rows = g.get("71")?.trim() ?? "1";
  if (cols !== "1" || rows !== "1") {
    for (const code of [70, 71, 44, 45]) {
      const v = g.get(String(code));
      if (v !== undefined) out.push([gc(code), v]);
    }
  }
  for (const code of [210, 220, 230]) {
    const v = g.get(String(code));
    if (v !== undefined) out.push([gc(code), v]);
  }
  return out;
}

function uniqueBlockName(base: string, used: Set<string>): string {
  let name = blockName(base);
  let n = 1;
  while (used.has(name)) name = `${blockName(base)}_${++n}`;
  used.add(name);
  return name;
}

function addDefinedBlock(dxf: DxfWriter, name: string, program: DrawProgram, attributes: DxfBlockAttribute[]): void {
  const block = dxf.addBlock(name);
  for (const op of program.ops) renderOp(block, op);
  addBlockAttdefs(block, attributes);
}

function insertWithAttribs(
  dxf: DxfWriter,
  name: string,
  insertX: number,
  attributes: DxfBlockAttribute[]
): void {
  const insert: Insert = dxf.addInsert(name, point3d(insertX, 0, 0), byLayer(LAYER_BODY));
  for (const a of attributes) {
    const world = { ...a, x: insertX + (a.x ?? 0) };
    dxf.addAttrib(point3d(world.x ?? 0, a.y ?? 0, 0), a.h ?? 2.8, a.tag, a.value, insert, attrTextOptions(world));
  }
}

export type DxfInsertPinView = "collapsed" | "expanded" | "both";

export interface DxfExportOptions {
  /**
   * Which pin view to INSERT. The expanded block definition is always written
   * when the device has expandable connectors; LT users INSERT the other
   * definition from this same drawing (LT has no BLOCKREPLACE).
   */
  insertPinView?: DxfInsertPinView;
}

function buildDxf(
  programs: DrawProgram[],
  cables: { label: string }[],
  expandedPrograms: DrawProgram[] | undefined,
  insertPinView: DxfInsertPinView
): string {
  const dxf = new DxfWriter();
  dxf.setUnits(Units.Millimeters);
  dxf.setVariable("$ACADVER", { 1: ACAD_VERSION });
  for (const layer of DXF_LAYERS) {
    dxf.addLayer(layer.name, layer.color, "Continuous");
  }

  interface Placement {
    name: string;
    expandedName?: string;
    program: DrawProgram;
    expanded?: DrawProgram;
    insertX: number;
    expandedInsertX?: number;
    attributes: DxfBlockAttribute[];
  }

  const placements: Placement[] = [];
  let cursor = 0;
  const used = new Set<string>();
  for (let i = 0; i < programs.length; i++) {
    const program = programs[i];
    const name = uniqueBlockName(program.title, used);
    const expanded = expandedPrograms?.[i];
    const expandedName = expanded ? uniqueBlockName(`${program.title}_EXPANDED`, used) : undefined;
    const attributes = deviceAttributes(program);
    placements.push({
      name,
      expandedName,
      program,
      expanded,
      insertX: cursor,
      expandedInsertX: insertPinView === "both" && expanded ? cursor + program.width + BLOCK_GAP : cursor,
      attributes
    });
    let step = program.width + BLOCK_GAP;
    if (insertPinView === "both" && expanded) step += expanded.width + BLOCK_GAP;
    cursor += step;
  }

  for (const p of placements) {
    addDefinedBlock(dxf, p.name, p.program, p.attributes);
    if (p.expandedName && p.expanded) {
      addDefinedBlock(dxf, p.expandedName, p.expanded, deviceAttributes(p.expanded));
    }
  }
  for (const p of placements) {
    const hasExpanded = Boolean(p.expandedName && p.expanded);
    if (insertPinView !== "expanded" || !hasExpanded) {
      insertWithAttribs(dxf, p.name, p.insertX, p.attributes);
    }
    if (p.expandedName && p.expanded && (insertPinView === "expanded" || insertPinView === "both")) {
      const x = insertPinView === "both" ? (p.expandedInsertX ?? p.insertX) : p.insertX;
      insertWithAttribs(dxf, p.expandedName, x, deviceAttributes(p.expanded));
    }
  }
  collapseAttribSeqEnds(dxf.modelSpace.entities);

  const attrBottom = placements.reduce((m, p) => Math.min(m, attributesBottomY(p.attributes)), 0);
  let cy = Math.min(-16, attrBottom - 8);
  for (const c of cables) {
    dxf.addText(point3d(0, cy - 2, 0), 2.0, dxfText(c.label), byLayer(LAYER_TEXT));
    cy -= 7.2;
  }

  const extMaxX = placements.reduce((m, p) => {
    let right = p.insertX + p.program.width;
    if (insertPinView === "both" && p.expanded && p.expandedInsertX !== undefined) {
      right = Math.max(right, p.expandedInsertX + p.expanded.width);
    }
    return Math.max(m, right);
  }, 64);
  const extMaxY = placements.reduce((m, p) => {
    let h = p.program.height;
    if (p.expanded && (insertPinView === "expanded" || insertPinView === "both")) {
      h = Math.max(h, p.expanded.height);
    }
    return Math.max(m, h);
  }, 13);
  dxf.setVariable("$EXTMIN", { 10: -STUB_MARGIN, 20: Math.min(-20, cy, attrBottom - 10), 30: 0 });
  dxf.setVariable("$EXTMAX", { 10: extMaxX + STUB_MARGIN, 20: extMaxY + 10, 30: 0 });

  const raw = dxf.stringify();
  const attrs = placements[0]?.attributes ?? [];
  return canonicalizeDxfEntities(patchAttributeRecords(raw, attrs));
}

/**
 * The AutoCAD DXF adapter. Validates via the SDK (inside buildDevicePrograms),
 * then renders the per-device DrawPrograms into a single drawing, blocks in a row.
 * When a device has expandable pins (a poles[] map or a resolved pinout), the DXF
 * also defines a sibling `<NAME>_EXPANDED` block with the same attributes,
 * insertion point, and body width.
 */
export const DxfAdapter: Adapter = {
  id: "dxf",
  label: "AutoCAD DXF (schematic block)",
  fileExtension: "dxf",

  export(device: OdioDevice, opts?: Record<string, unknown>): AdapterResult {
    const insertPinView: DxfInsertPinView =
      opts?.insertPinView === "expanded" || opts?.insertPinView === "both" || opts?.insertPinView === "collapsed"
        ? opts.insertPinView
        : "collapsed";
    const { programs, expandedPrograms, hasExpandablePins, cables, warnings, fileBase } =
      buildDevicePrograms(device);
    if (programs.length === 0) {
      throw new Error("DXF adapter: document expanded to zero device blocks.");
    }
    const content = buildDxf(programs, cables, hasExpandablePins ? expandedPrograms : undefined, insertPinView);
    const extra = [...warnings];
    if (hasExpandablePins) {
      const swap =
        "AutoCAD LT has no BLOCKREPLACE; INSERT the other definition from this drawing. " +
        "Full AutoCAD can run ODIOPINS after the add-in is loaded.";
      if (insertPinView === "expanded") {
        extra.push(
          "This drawing also defines the collapsed (unnamed-suffix) block. The inserted block is the expanded view (one pin per GPIO/relay/pole). " +
            swap
        );
      } else if (insertPinView === "both") {
        extra.push(
          "This drawing inserts both the collapsed and <NAME>_EXPANDED blocks side by side (same attributes and insertion-point convention). " +
            swap
        );
      } else {
        extra.push(
          "This drawing also defines a <NAME>_EXPANDED block (one pin per GPIO/relay/pole). " +
            "The inserted block is the collapsed view. To show every pin, INSERT the _EXPANDED definition. " +
            swap
        );
      }
    }
    return { files: [{ path: `${fileBase}.dxf`, content }], warnings: extra };
  }
};
