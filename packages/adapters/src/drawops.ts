// Host-agnostic "draw program" for an ODIO schematic block.
//
// buildDevicePrograms() turns an ODIO document into one or more DrawProgram — an
// ordered list of primitive ops (rect, line, circle, text, connection point) plus
// editable fields, in a normalized millimetre space with the origin at the block's
// bottom-left and Y up. This is the SINGLE source of the block layout: the DXF
// adapter renders it, and the native AutoCAD / Visio / InDesign add-ins consume
// the same program (each host applies its own unit scale / Y-flip and font fitting),
// so every surface draws identical blocks. Text ops carry `maxWidth` so each host
// truncates with its own font metrics; the DXF renderer uses CHAR_W (exported
// here) so its box sizing and truncation share one estimate.
//
// Layout (top to bottom), shared by AutoCAD DXF and Visio:
//   rounded-rect body
//   header row:    MANUFACTURER (left) | MODEL (right)
//   system-id row: SYSTEM_ID (centered, editable)
//   port area:     inputs left, outputs right, bidirectional on BOTH sides
//                  pin + type abbreviation outside (above the pin); designation inside
//   footer row:    LOCATION (left) | POWER (center, prefilled, editable) | MOUNT_STYLE (right)
// Constants below are the style knobs — adjust them to restyle the block.

import {
  validateDocument,
  flattenBundle,
  formatErrors,
  type OdioDevice,
  type Bundle,
  type CableBody,
  type FlattenedDevice
} from "@opendeviceio/sdk";

import { buildBlockModel, blockTitle, BIDI_TYPE_TAG, type BlockModel, type BlockPort } from "./block.js";
import { deviceHasExpandablePins, type PinView } from "./ports.js";

// --- Layout constants (millimetres) — tweak these to restyle the block ------
/** Outer-body corner radius. */
export const CORNER_R = 2.5;
/** Top band: manufacturer left, model right. */
export const HEADER_H = 7.0;
/** Second band: SYSTEM_ID only, centered and editable. */
export const SYSTEM_ID_H = 6.5;
/** Bottom band: LOCATION left, POWER center (prefilled, editable), MOUNT_STYLE right. */
export const FOOTER_H = 6.5;
export const HEADER_TEXT_H = 3.2;
export const FIELD_TEXT_H = 2.8;
/** Port designation (inside, against the body edge). */
export const NAME_TEXT_H = 2.4;
/** Connector abbreviation (outside, above the pin), e.g. HDMI, RJ45, PHX5. */
export const TYPE_TEXT_H = 1.8;
/** "BIDI" tag above a bidirectional pin's typeline. */
export const BIDI_TEXT_H = 1.4;
/** Kept as aliases so existing imports keep compiling. */
export const TITLE_TEXT_H = HEADER_TEXT_H;
export const SUBTITLE_TEXT_H = FIELD_TEXT_H;
const ROW_PITCH = 8;
const TOP_PORT_PAD = 2.5;
const BOTTOM_PORT_PAD = 2.5;
export const STUB_LEN = 10;
const TERMINAL_R = 0.8;
const EDGE_PAD = 2.5;
const COL_GAP = 8;
/** Type-text baseline offset above the pin line. */
const TYPE_ABOVE = 1.5;
const MIN_BODY_WIDTH = 56;
const MAX_BODY_WIDTH = 220;
/** Glyph-width fraction used for box sizing + label fitting (see dxf.ts note). */
export const CHAR_W = 0.95;

/**
 * Named layers. Colour lives on the layer (ByLayer / ACI 256 on every entity)
 * so a user can restyle the block by changing these four colours.
 *   ODIO-BODY / ODIO-PIN  — green (ACI 3) by default
 *   ODIO-TEXT / ODIO-ATTR / ODIO-CONN-TYPE — default white/black (ACI 7)
 */
export const LAYER_BODY = "ODIO-BODY";
export const LAYER_PIN = "ODIO-PIN";
export const LAYER_TEXT = "ODIO-TEXT";
export const LAYER_ATTR = "ODIO-ATTR";
export const LAYER_CONN_TYPE = "ODIO-CONN-TYPE";
/** Aliases used by older hosts / tests; same layers as above. */
export const LAYER_DEVICE = LAYER_BODY;
export const LAYER_PORTS = LAYER_PIN;

export type DrawAlign = "left" | "center" | "right";

/** One primitive in a {@link DrawProgram} (mm, origin bottom-left, Y up). */
export type DrawOp =
  | {
      op: "rect";
      x: number;
      y: number;
      w: number;
      h: number;
      fill?: string;
      stroke: boolean;
      /** Corner radius (mm). Hosts that do not honour this draw a sharp rectangle. */
      cornerRadius?: number;
      layer: string;
    }
  | { op: "line"; x1: number; y1: number; x2: number; y2: number; layer: string }
  | { op: "circle"; x: number; y: number; r: number; layer: string }
  | {
      op: "text";
      x: number;
      y: number;
      h: number;
      value: string;
      align: DrawAlign;
      /** "middle" = vertically centre on y; "baseline" = y is the text baseline. */
      valign: "middle" | "baseline";
      bold?: boolean;
      /** Host should truncate `value` to this rendered width (mm). */
      maxWidth?: number;
      /**
       * When set, this text is backed by an editable {@link DrawField} of the
       * same tag. The DXF / updated CAD & Visio hosts render the field (attribute
       * or Shape Data) instead of a static TEXT entity, so the value stays editable.
       */
      tag?: string;
      layer: string;
    }
  | { op: "connection"; x: number; y: number; label: string };

/** Device identity carried on a {@link DrawProgram} for host-specific metadata. */
export interface DrawProgramIdentity {
  manufacturer?: string;
  model?: string;
  /** Document-level OpenDeviceIO id, e.g. "lightware/ucx-4x2-hc60d". */
  odioId?: string;
}

/**
 * An editable (or prefilled) field. DXF emits ATTDEF/ATTRIB; Visio emits Shape
 * Data; the AutoCAD add-in emits AttributeDefinitions. Visible fields also have
 * a tagged text op so older hosts still show the value.
 */
export interface DrawField {
  tag: string;
  prompt: string;
  value: string;
  visible: boolean;
  preset: boolean;
  x: number;
  y: number;
  h: number;
  align: DrawAlign;
  valign: "middle" | "baseline";
  maxWidth?: number;
  layer: string;
}

/** A complete block as host-agnostic ops. */
export interface DrawProgram {
  units: "mm";
  /** Block bounding width/height (mm) of the body (pins extend past this). */
  width: number;
  height: number;
  /** Block title (manufacturer + model), for naming/labelling by the host. */
  title: string;
  /** Identity fields used to prefill manufacturer / model / odio id. */
  identity?: DrawProgramIdentity;
  /** Editable + prefilled fields (header, footer, invisible notes / id). */
  fields?: DrawField[];
  /** Which pin view this program was built for. */
  pinView?: PinView;
  ops: DrawOp[];
}

/** Estimated rendered width of a string at text height `h` (mm). */
export function textWidth(s: string, h: number): number {
  return s.length * h * CHAR_W;
}

/** Truncate `s` so its rendered width fits `maxWidth` (mm), with a ".." suffix. */
export function truncateToWidth(s: string, h: number, maxWidth: number): string {
  const maxChars = Math.max(1, Math.floor(maxWidth / (h * CHAR_W)));
  if (s.length <= maxChars) return s;
  return maxChars <= 2 ? s.slice(0, maxChars) : `${s.slice(0, maxChars - 2)}..`;
}

/** Interior designation column width (types sit outside the body). */
function designationWidth(col: BlockPort[]): number {
  let w = 0;
  for (const p of col) w = Math.max(w, textWidth(p.name, NAME_TEXT_H));
  return w;
}

/** Exclusive I/O rows; bidirectional rows start after this so both sides share a Y. */
export function uniqueRowCount(model: BlockModel): number {
  return Math.max(model.left.length, model.right.length, 0);
}

/** Total row count used for block height (unique I/O + aligned bidirectional). */
export function totalRowCount(model: BlockModel): number {
  return Math.max(uniqueRowCount(model) + model.both.length, 1);
}

function bandStack(): number {
  return HEADER_H + SYSTEM_ID_H + FOOTER_H + TOP_PORT_PAD + BOTTOM_PORT_PAD;
}

/** Block body size from the model's rows + designation / header / footer widths. */
export function blockDims(model: BlockModel): { width: number; height: number } {
  const rows = totalRowCount(model);
  const height = bandStack() + rows * ROW_PITCH;
  const contentW =
    EDGE_PAD * 2 +
    designationWidth([...model.left, ...model.both]) +
    designationWidth([...model.right, ...model.both]) +
    COL_GAP;
  const headerW =
    EDGE_PAD * 2 +
    textWidth(model.title.split(" ")[0] ?? "", HEADER_TEXT_H) +
    textWidth(model.title, HEADER_TEXT_H) * 0.55 +
    COL_GAP;
  const mfgW = textWidth(model.title, HEADER_TEXT_H) + EDGE_PAD * 2;
  const subtitleW = model.subtitle ? textWidth(model.subtitle, FIELD_TEXT_H) + EDGE_PAD * 2 : 0;
  const width = Math.min(MAX_BODY_WIDTH, Math.max(MIN_BODY_WIDTH, contentW, headerW, mfgW, subtitleW));
  return { width, height };
}

interface DeviceView {
  device: { manufacturer?: string; model?: string };
  ports: OdioDevice["ports"];
  power?: OdioDevice["power"];
  /** Document-level OpenDeviceIO id (e.g. "lightware/ucx-4x2-hc60d"), when known. */
  id?: string;
}

function pushField(ops: DrawOp[], fields: DrawField[], field: DrawField): void {
  fields.push(field);
  if (!field.visible) return;
  ops.push({
    op: "text",
    x: field.x,
    y: field.y,
    h: field.h,
    value: field.value,
    align: field.align,
    valign: field.valign,
    bold: field.tag === "MANUFACTURER" || field.tag === "MODEL",
    maxWidth: field.maxWidth,
    tag: field.tag,
    layer: field.layer
  });
}

export interface BuildProgramOptions {
  pinView?: PinView;
  /** Force a body width so collapsed and expanded blocks share a footprint. */
  width?: number;
}

/** Build the schematic block for one device as a {@link DrawProgram}. */
export function buildDeviceProgram(
  view: DeviceView,
  titleOverride?: string,
  opts: BuildProgramOptions = {}
): DrawProgram {
  const pinView = opts.pinView ?? "collapsed";
  const model = buildBlockModel(view, { pinView });
  const dims = blockDims(model);
  const W = opts.width ?? dims.width;
  const H = dims.height;
  const ops: DrawOp[] = [];
  const fields: DrawField[] = [];

  // Rounded body + three horizontal rules (header / system-id / footer).
  ops.push({
    op: "rect",
    x: 0,
    y: 0,
    w: W,
    h: H,
    stroke: true,
    cornerRadius: CORNER_R,
    layer: LAYER_DEVICE
  });
  const headerRuleY = H - HEADER_H;
  const systemRuleY = H - HEADER_H - SYSTEM_ID_H;
  const footerRuleY = FOOTER_H;
  ops.push({ op: "line", x1: 0, y1: headerRuleY, x2: W, y2: headerRuleY, layer: LAYER_DEVICE });
  ops.push({ op: "line", x1: 0, y1: systemRuleY, x2: W, y2: systemRuleY, layer: LAYER_DEVICE });
  ops.push({ op: "line", x1: 0, y1: footerRuleY, x2: W, y2: footerRuleY, layer: LAYER_DEVICE });

  const halfW = Math.max(8, (W - EDGE_PAD * 2 - COL_GAP) / 2);
  const thirdW = Math.max(8, (W - EDGE_PAD * 2) / 3);
  const headerY = H - HEADER_H / 2;
  const systemY = H - HEADER_H - SYSTEM_ID_H / 2;
  const footerY = FOOTER_H / 2;
  const manufacturer = view.device.manufacturer ?? "";
  const modelName = view.device.model ?? "";
  const power = model.subtitle ?? "";

  pushField(ops, fields, {
    tag: "MANUFACTURER",
    prompt: "Manufacturer",
    value: manufacturer,
    visible: true,
    preset: true,
    x: EDGE_PAD,
    y: headerY,
    h: HEADER_TEXT_H,
    align: "left",
    valign: "middle",
    maxWidth: halfW,
    layer: LAYER_ATTR
  });
  pushField(ops, fields, {
    tag: "MODEL",
    prompt: "Model",
    value: modelName,
    visible: true,
    preset: true,
    x: W - EDGE_PAD,
    y: headerY,
    h: HEADER_TEXT_H,
    align: "right",
    valign: "middle",
    maxWidth: halfW,
    layer: LAYER_ATTR
  });
  pushField(ops, fields, {
    tag: "SYSTEM_ID",
    prompt: "System ID",
    value: "",
    visible: true,
    preset: false,
    x: W / 2,
    y: systemY,
    h: FIELD_TEXT_H,
    align: "center",
    valign: "middle",
    maxWidth: W - EDGE_PAD * 2,
    layer: LAYER_ATTR
  });
  pushField(ops, fields, {
    tag: "LOCATION",
    prompt: "Location",
    value: "",
    visible: true,
    preset: false,
    x: EDGE_PAD,
    y: footerY,
    h: FIELD_TEXT_H,
    align: "left",
    valign: "middle",
    maxWidth: thirdW,
    layer: LAYER_ATTR
  });
  pushField(ops, fields, {
    tag: "POWER",
    prompt: "Power",
    value: power,
    visible: true,
    preset: false,
    x: W / 2,
    y: footerY,
    h: FIELD_TEXT_H,
    align: "center",
    valign: "middle",
    maxWidth: thirdW,
    layer: LAYER_ATTR
  });
  pushField(ops, fields, {
    tag: "MOUNT_STYLE",
    prompt: "Mount Style",
    value: "",
    visible: true,
    preset: false,
    x: W - EDGE_PAD,
    y: footerY,
    h: FIELD_TEXT_H,
    align: "right",
    valign: "middle",
    maxWidth: thirdW,
    layer: LAYER_ATTR
  });
  // Invisible: still in Properties / Shape Data / data extraction, not on the drawing.
  pushField(ops, fields, {
    tag: "NOTES",
    prompt: "Notes",
    value: "",
    visible: false,
    preset: false,
    x: EDGE_PAD,
    y: -4,
    h: FIELD_TEXT_H,
    align: "left",
    valign: "baseline",
    layer: LAYER_ATTR
  });
  pushField(ops, fields, {
    tag: "ODIO_ID",
    prompt: "OpenDeviceIO ID",
    value: view.id ?? "",
    visible: false,
    preset: true,
    x: EDGE_PAD,
    y: -8,
    h: FIELD_TEXT_H,
    align: "left",
    valign: "baseline",
    layer: LAYER_ATTR
  });

  // Designation budgets (interior). Types sit outside, so they are not in the budget.
  const leftColW = designationWidth([...model.left, ...model.both]);
  const rightColW = designationWidth([...model.right, ...model.both]);
  const interior = Math.max(0, W - EDGE_PAD * 2 - COL_GAP);
  const totalColW = leftColW + rightColW || 1;
  const leftHas = model.left.length + model.both.length;
  const rightHas = model.right.length + model.both.length;
  const leftBudget = leftHas ? Math.max(8, (interior * leftColW) / totalColW) : 0;
  const rightBudget = rightHas ? Math.max(8, (interior * rightColW) / totalColW) : 0;

  const topRowY = H - HEADER_H - SYSTEM_ID_H - TOP_PORT_PAD - ROW_PITCH / 2;
  const placeColumn = (col: BlockPort[], side: "left" | "right", startIndex = 0) => {
    const budget = side === "left" ? leftBudget : rightBudget;
    const labelX = side === "left" ? EDGE_PAD : W - EDGE_PAD;
    const align: DrawAlign = side === "left" ? "left" : "right";
    const edgeX = side === "left" ? 0 : W;
    const tipX = side === "left" ? -STUB_LEN : W + STUB_LEN;
    const midStubX = side === "left" ? -STUB_LEN / 2 : W + STUB_LEN / 2;
    for (let i = 0; i < col.length; i++) {
      const p = col[i];
      const y = topRowY - (startIndex + i) * ROW_PITCH;
      ops.push({ op: "line", x1: edgeX, y1: y, x2: tipX, y2: y, layer: LAYER_PIN });
      ops.push({ op: "circle", x: tipX, y, r: TERMINAL_R, layer: LAYER_PIN });
      ops.push({ op: "connection", x: tipX, y, label: p.name });
      // Designation inside, against the body edge.
      ops.push({
        op: "text",
        x: labelX,
        y,
        h: NAME_TEXT_H,
        value: p.name,
        align,
        valign: "middle",
        maxWidth: budget,
        layer: LAYER_TEXT
      });
      // Connector abbreviation outside, above the pin.
      ops.push({
        op: "text",
        x: midStubX,
        y: y + TYPE_ABOVE,
        h: TYPE_TEXT_H,
        value: p.type,
        align: "center",
        valign: "baseline",
        layer: LAYER_CONN_TYPE
      });
      if (p.direction === "bidirectional") {
        ops.push({
          op: "text",
          x: midStubX,
          y: y + TYPE_ABOVE + TYPE_TEXT_H + 0.3,
          h: BIDI_TEXT_H,
          value: BIDI_TYPE_TAG,
          align: "center",
          valign: "baseline",
          layer: LAYER_CONN_TYPE
        });
      }
    }
  };
  placeColumn(model.left, "left");
  placeColumn(model.right, "right");
  // Bidirectional ports share a Y on both edges so either side is a valid snap.
  const bidiStart = uniqueRowCount(model);
  placeColumn(model.both, "left", bidiStart);
  placeColumn(model.both, "right", bidiStart);

  const identity = {
    manufacturer: view.device.manufacturer,
    model: view.device.model,
    odioId: view.id
  };
  return { units: "mm", width: W, height: H, title: titleOverride ?? model.title, identity, fields, pinView, ops };
}

export interface CableAnnotation {
  label: string;
}

/** Programs + cable annotations for a whole document (device/bundle/cable). */
export interface DocumentPrograms {
  /** Default (collapsed) programs — one per device block. */
  programs: DrawProgram[];
  /** Expanded-pin programs, parallel to `programs`, when any connector can expand. */
  expandedPrograms?: DrawProgram[];
  /** True when at least one terminal can be shown per-pin. */
  hasExpandablePins?: boolean;
  cables: CableAnnotation[];
  warnings: string[];
  /** Filename-safe base derived from the document identity. */
  fileBase: string;
}

/** Collapsed + expanded programs that share a footprint width. */
export function buildDeviceProgramPair(
  view: DeviceView,
  titleOverride?: string
): { collapsed: DrawProgram; expanded: DrawProgram; expandable: boolean } {
  const collapsedModel = buildBlockModel(view, { pinView: "collapsed" });
  const expandedModel = buildBlockModel(view, { pinView: "expanded" });
  const width = Math.max(blockDims(collapsedModel).width, blockDims(expandedModel).width);
  return {
    collapsed: buildDeviceProgram(view, titleOverride, { pinView: "collapsed", width }),
    expanded: buildDeviceProgram(view, titleOverride, { pinView: "expanded", width }),
    expandable: deviceHasExpandablePins(view)
  };
}

function fileSlug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "device";
}

function cableLabel(cable: CableBody, qty: number): string {
  const base = `${cable.manufacturer ?? ""} ${cable.model ?? cable.sku ?? cable.label ?? "cable"}`.trim();
  const ends = (cable.ends ?? []).map((e) => (e as { connector?: string }).connector ?? "?").join(" <-> ");
  const q = qty > 1 ? ` x${qty}` : "";
  return `CABLE: ${base}${q}${ends ? ` [${ends}]` : ""}`;
}

/**
 * Validate the document and build a {@link DrawProgram} per device block: one for
 * a device, one per leaf-device-unit for a bundle (chassis cards labelled by slot),
 * and a labelled empty box for a standalone cable. When any connector has a pin
 * map, a parallel expanded program is included.
 */
export function buildDevicePrograms(document: OdioDevice): DocumentPrograms {
  const routed = validateDocument(document);
  if (!routed.valid) {
    throw new Error(
      `DrawOps: input is not a valid OpenDeviceIO ${routed.kind} document:\n${formatErrors(routed.errors)}`
    );
  }

  const programs: DrawProgram[] = [];
  const expandedPrograms: DrawProgram[] = [];
  const cables: CableAnnotation[] = [];
  const warnings: string[] = [];
  let hasExpandablePins = false;

  if (routed.kind === "bundle") {
    const bundle = document as unknown as Bundle;
    const flat = flattenBundle(bundle);
    for (const entry of flat.devices) {
      const v = entry.device as FlattenedDevice & { slot?: string };
      if (!v.device?.manufacturer || !v.device?.model) {
        warnings.push(`Bundle leaf "${entry.path.join(" / ")}": missing manufacturer/model; skipped.`);
        continue;
      }
      const base = blockTitle(v.device);
      const slot = entry.slot;
      const qty = entry.quantity >= 1 ? entry.quantity : 1;
      for (let unit = 1; unit <= qty; unit++) {
        const suffix = qty > 1 ? ` #${unit}` : "";
        const title = (slot ? `${base} [${slot}]` : base) + suffix;
        const leafId = (v as FlattenedDevice & { id?: string }).id;
        const pair = buildDeviceProgramPair(
          { device: v.device, ports: v.ports, power: v.power, id: leafId },
          title
        );
        programs.push(pair.collapsed);
        expandedPrograms.push(pair.expanded);
        if (pair.expandable) hasExpandablePins = true;
      }
    }
    for (const entry of flat.cables) cables.push({ label: cableLabel(entry.cable as CableBody, entry.quantity) });
    for (const ref of flat.unresolvedRefs) warnings.push(`Unresolved ${ref.type} reference at "${ref.path.join(" / ")}".`);
    return {
      programs,
      expandedPrograms: hasExpandablePins ? expandedPrograms : undefined,
      hasExpandablePins,
      cables,
      warnings,
      fileBase: fileSlug(`${bundle.bundle?.manufacturer ?? ""}-${bundle.bundle?.model ?? "bundle"}`)
    };
  }

  if (routed.kind === "cable") {
    const cable = (document as unknown as { cable: CableBody }).cable;
    cables.push({ label: cableLabel(cable, 1) });
    const pair = buildDeviceProgramPair({
      device: { manufacturer: cable.manufacturer, model: cable.model ?? cable.label },
      ports: [] as never
    });
    programs.push(pair.collapsed);
    return { programs, cables, warnings, fileBase: fileSlug(`${cable.manufacturer ?? ""}-${cable.model ?? cable.label ?? "cable"}`) };
  }

  const view = document as unknown as DeviceView;
  const pair = buildDeviceProgramPair({
    device: view.device,
    ports: view.ports,
    power: view.power,
    id: view.id ?? (document as { id?: string }).id
  });
  programs.push(pair.collapsed);
  if (pair.expandable) {
    expandedPrograms.push(pair.expanded);
    hasExpandablePins = true;
  }
  return {
    programs,
    expandedPrograms: hasExpandablePins ? expandedPrograms : undefined,
    hasExpandablePins,
    cables,
    warnings,
    fileBase: fileSlug(`${view.device?.manufacturer ?? ""}-${view.device?.model ?? "device"}`)
  };
}
