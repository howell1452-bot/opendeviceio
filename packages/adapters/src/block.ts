// Shared schematic-block model used by the DXF and Visio adapters.
//
// Both adapters render a device as a titled block with a header band (manufacturer
// + model + a power summary line) and two columns of I/O rows — inputs on the
// left edge, outputs on the right, and bidirectional ports on BOTH edges at the
// same height, tagged "(BIDI)" on the type line so a user can wire either side —
// where each row carries a two-line label: the port name on top and the physical
// connector type beneath (e.g. "HDMI IN 1" / "HDMI", mirroring an AVCAD block's
// "IN 1" / "2 RCA"). This module computes that abstract model once (which ports
// go on which side, their labels, the connector type line, and the power subtitle)
// so DXF and Visio agree on content and only differ in how they draw it.

import {
  expandConnectors,
  pinInstances,
  type ExpandedConnector,
  type PinView,
  type PortDirection
} from "./ports.js";

/** One rendered I/O row: a name line + a connector-type line + its side. */
export interface BlockPort {
  /** Primary label line, e.g. "HDMI IN 1". */
  name: string;
  /** Connector/type line, e.g. "HDMI", "RJ45", "3.5 mm". */
  type: string;
  /** Side of the block this row sits on. */
  direction: PortDirection;
}

/** The abstract block: a title, optional power subtitle, and port columns. */
export interface BlockModel {
  /** "<manufacturer> <model>", e.g. "Crestron UC-ENGINE". */
  title: string;
  /** Power summary, e.g. "24 VDC · 0.83 A" or "100-240 VAC 50/60 Hz". */
  subtitle?: string;
  /** Input rows (left edge). */
  left: BlockPort[];
  /** Output rows (right edge). */
  right: BlockPort[];
  /**
   * Bidirectional rows, drawn on BOTH edges at the same height so the user can
   * snap a wire to either an input-side or an output-side connection point.
   */
  both: BlockPort[];
}

/** Identity fields the block model reads. */
interface BlockDeviceIdentity {
  manufacturer?: string;
  model?: string;
}

/** A power input as described by the ODIO device schema (loose view). */
interface PowerInputView {
  type?: string;
  connector?: string;
  standard?: string;
  voltageRange?: string;
  nominalVoltage?: number;
  frequencyHz?: string;
}

/** Device-level power as described by the ODIO device schema (loose view). */
interface PowerView {
  inputs?: PowerInputView[];
  consumptionWatts?: { typical?: number; max?: number };
}

/** The device view the block model reads: identity + ports + optional power. */
export interface BlockDeviceView {
  device: BlockDeviceIdentity;
  ports: Parameters<typeof expandConnectors>[0]["ports"];
  power?: PowerView;
}

/** "<manufacturer> <model>" trimmed, falling back to "Device". */
export function blockTitle(d: BlockDeviceIdentity): string {
  const t = `${d.manufacturer ?? ""} ${d.model ?? ""}`.trim();
  return t.length > 0 ? t : "Device";
}

// Pretty names for the common physical connectors, so the type line reads like a
// CAD block ("HDMI", "RJ45", "XLR-3") rather than a raw vocabulary slug.
const CONNECTOR_PRETTY: Record<string, string> = {
  "hdmi": "HDMI",
  "hdmi-type-a": "HDMI",
  "hdmi-type-c": "Mini-HDMI",
  "hdmi-type-d": "Micro-HDMI",
  "displayport": "DisplayPort",
  "mini-displayport": "Mini-DP",
  "usb-c": "USB-C",
  "usb-type-c": "USB-C",
  "usb-a": "USB-A",
  "usb-type-a": "USB-A",
  "usb-b": "USB-B",
  "usb-type-b": "USB-B",
  "usb-micro-b": "Micro-USB",
  "usb-mini-b": "Mini-USB",
  "rj45": "RJ45",
  "ethercon": "etherCON",
  "rj11": "RJ11",
  "bnc": "BNC",
  "bnc-sdi": "BNC (SDI)",
  "sdi": "BNC (SDI)",
  "rca": "RCA",
  "xlr-3": "XLR-3",
  "xlr-3-male": "XLR-3 (M)",
  "xlr-3-female": "XLR-3 (F)",
  "xlr-5": "XLR-5",
  "trs": "TRS",
  "trs-3.5mm": "3.5 mm",
  "3.5mm": "3.5 mm",
  "minijack": "3.5 mm",
  "phoenix-2": "Phoenix 2",
  "phoenix-3": "Phoenix 3",
  "phoenix-4": "Phoenix 4",
  "phoenix-5": "Phoenix 5",
  "phoenix-6": "Phoenix 6",
  "terminal-block": "Terminal",
  "captive-screw": "Captive screw",
  "iec-c14": "IEC C14",
  "iec-c20": "IEC C20",
  "barrel-dc": "DC barrel",
  "dc-barrel": "DC barrel",
  "fiber-lc": "LC fiber",
  "fiber-sc": "SC fiber",
  "lc": "LC fiber",
  "st": "ST fiber",
  "vga": "VGA",
  "hd15": "HD15",
  "hd15-vga": "HD15",
  "vga-hd15": "HD15",
  "db9": "DB9",
  "db15": "DB15",
  "speakon": "speakON",
  "euroblock": "Euroblock"
};

/** Humanise an unmapped connector slug (uppercase short tokens, spaces for dashes). */
function humanizeConnector(slug: string): string {
  return slug
    .split("-")
    .map((part) =>
      part.length <= 3 ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1)
    )
    .join(" ");
}

/** Pretty display name for a physical connector vocabulary value. */
export function prettifyConnector(connector: string, connectorOther?: string): string {
  if (connector === "other") return connectorOther ?? "other";
  return CONNECTOR_PRETTY[connector] ?? humanizeConnector(connector);
}

/** The connector-type line for a terminal: physical jack first, then signal. */
export function connectorTypeLabel(t: ExpandedConnector): string {
  if (t.connector === "other") {
    return t.connectorOther ?? t.primaryTransport ?? t.primaryDomain ?? "other";
  }
  return prettifyConnector(t.connector);
}

/** Format a single power input as a compact descriptor. */
function powerInputLabel(input: PowerInputView): string | undefined {
  switch (input.type) {
    case "dc": {
      if (typeof input.nominalVoltage === "number") return `${input.nominalVoltage} VDC`;
      if (input.voltageRange) return `${input.voltageRange} DC`;
      return "DC";
    }
    case "ac": {
      const v = input.voltageRange ?? (input.nominalVoltage ? `${input.nominalVoltage}V` : "");
      const f = input.frequencyHz ? ` ${input.frequencyHz} Hz` : "";
      return `${v ? `${v} ` : ""}VAC${f}`.replace(/\s+/g, " ").trim();
    }
    case "poe":
      return input.standard ? `PoE (${input.standard})` : "PoE";
    case "usb-pd":
      return "USB-PD";
    default:
      return input.type ? input.type.toUpperCase() : undefined;
  }
}

/** Build the power subtitle line (e.g. "24 VDC · 30 W max") or undefined. */
export function powerSubtitle(power?: PowerView): string | undefined {
  if (!power) return undefined;
  const parts: string[] = [];
  for (const input of power.inputs ?? []) {
    const label = powerInputLabel(input);
    if (label && !parts.includes(label)) parts.push(label);
  }
  const watts = power.consumptionWatts?.max ?? power.consumptionWatts?.typical;
  if (typeof watts === "number" && watts > 0) {
    const suffix = power.consumptionWatts?.max ? " max" : "";
    parts.push(`${watts} W${suffix}`);
  }
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/**
 * ASCII tag drawn outside the body, above a bidirectional pin (survives DXF
 * text sanitising; do not use a Unicode arrow).
 */
export const BIDI_TYPE_TAG = "BIDI";

/**
 * Compact connector abbreviations for the pin typeline *outside* the body,
 * matching typical AV schematic shorthand (HDMI, RJ45, PHX5, DCB).
 */
export const CONNECTOR_ABBREV: Record<string, string> = {
  "hdmi": "HDMI",
  "hdmi-type-a": "HDMI",
  "hdmi-type-c": "mHDMI",
  "hdmi-type-d": "uHDMI",
  "displayport": "DP",
  "mini-displayport": "mDP",
  "usb-c": "USBC",
  "usb-type-c": "USBC",
  "usb-a": "USBA",
  "usb-type-a": "USBA",
  "usb-b": "USBB",
  "usb-type-b": "USBB",
  "usb-micro-b": "uUSB",
  "usb-mini-b": "mUSB",
  "rj45": "RJ45",
  "ethercon": "eCON",
  "rj11": "RJ11",
  "bnc": "BNC",
  "bnc-sdi": "BNC",
  "sdi": "BNC",
  "rca": "RCA",
  "xlr-3": "XLR3",
  "xlr-3-male": "XLR3m",
  "xlr-3-female": "XLR3f",
  "xlr-5": "XLR5",
  "trs": "TRS",
  "trs-3.5mm": "3.5mm",
  "3.5mm": "3.5mm",
  "minijack": "3.5mm",
  "phoenix-2": "PHX2",
  "phoenix-3": "PHX3",
  "phoenix-4": "PHX4",
  "phoenix-5": "PHX5",
  "phoenix-6": "PHX6",
  "phoenix-power": "PHX",
  "terminal-block": "TB",
  "captive-screw": "CAPT",
  "iec-c14": "C14",
  "iec-c20": "C20",
  "barrel-dc": "DCB",
  "dc-barrel": "DCB",
  "fiber-lc": "LC",
  "fiber-sc": "SC",
  "lc": "LC",
  "st": "ST",
  "vga": "VGA",
  "hd15": "HD15",
  "hd15-vga": "HD15",
  "vga-hd15": "HD15",
  "db9": "DB9",
  "db15": "DB15",
  "speakon": "sON",
  "euroblock": "EURO",
  "euroblock-3.5mm": "EURO",
  "euroblock-5mm": "EURO",
  "euroblock-5.08mm": "EURO"
};

/** Compact typeline for a connector (HDMI, RJ45, …). */
export function connectorAbbrev(connector: string, connectorOther?: string): string {
  if (connector === "other") {
    const raw = (connectorOther ?? "other").replace(/\s+/g, "");
    return raw.length > 8 ? raw.slice(0, 8) : raw;
  }
  if (CONNECTOR_ABBREV[connector]) return CONNECTOR_ABBREV[connector];
  const phoenix = /^phoenix-(\d+)$/.exec(connector);
  if (phoenix) return `PHX${phoenix[1]}`;
  // Prefer all-caps tokens so unmapped slugs become HD15, not Hd15.
  const pretty = prettifyConnector(connector, connectorOther).replace(/\s+/g, "");
  const caps = pretty.toUpperCase();
  return caps.length > 8 ? caps.slice(0, 8) : caps;
}

/** Outside-the-body typeline: compact abbreviation only (BIDI is a separate tag). */
export function blockPortType(t: ExpandedConnector): string {
  if (t.connector === "other") {
    return connectorAbbrev("other", t.connectorOther ?? t.primaryTransport ?? t.primaryDomain);
  }
  return connectorAbbrev(t.connector, t.connectorOther);
}

/**
 * Build the abstract {@link BlockModel} for a device: title + power subtitle and
 * the per-connector rows split into left (input), right (output), and both
 * (bidirectional, drawn on both edges at the same height). Each row carries a
 * name line and a connector-type line.
 */
export interface BuildBlockOptions {
  /** Collapsed (default) = one pin per connector; expanded = per-pin rows. */
  pinView?: PinView;
}

function hasPowerDomainPort(view: BlockDeviceView): boolean {
  return expandConnectors(view).some((t) => t.primaryDomain === "power");
}

/**
 * A left-side power pin synthesized from device-level power.inputs when the
 * device has no power-domain port (e.g. "12VDC PWR" / DCB, "AC PWR" / C14).
 */
export function powerInputPin(power?: PowerView): BlockPort | undefined {
  const input = power?.inputs?.[0];
  if (!input) return undefined;
  const connector =
    input.connector ??
    (input.type === "ac" ? "iec-c14" : input.type === "dc" ? "barrel-dc" : undefined);
  const type = connector ? connectorAbbrev(connector) : "PWR";
  let name = "PWR";
  if (input.type === "dc" && typeof input.nominalVoltage === "number") {
    name = `${input.nominalVoltage}VDC PWR`;
  } else if (input.type === "poe") {
    name = input.standard ? `PoE ${input.standard}` : "PoE PWR";
  } else if (input.type === "usb-pd") {
    name = "USB-PD PWR";
  } else if (input.type === "ac") {
    name = "AC PWR";
  }
  return { name, type, direction: "input" };
}

/**
 * Build the abstract {@link BlockModel} for a device: title + power subtitle and
 * the per-connector rows split into left (input), right (output), and both
 * (bidirectional, drawn on both edges at the same height). Each row carries a
 * name line and a connector-type line. Pass pinView: "expanded" to split
 * pole-mapped terminals into one row per pin.
 */
export function buildBlockModel(view: BlockDeviceView, opts: BuildBlockOptions = {}): BlockModel {
  const pinView = opts.pinView ?? "collapsed";
  const left: BlockPort[] = [];
  const right: BlockPort[] = [];
  const both: BlockPort[] = [];
  for (const t of expandConnectors(view)) {
    for (const inst of pinInstances(t, pinView)) {
      const port: BlockPort = {
        name: inst.label,
        type: blockPortType(inst),
        direction: inst.direction
      };
      if (inst.direction === "input") left.push(port);
      else if (inst.direction === "output") right.push(port);
      else both.push(port);
    }
  }
  if (!hasPowerDomainPort(view)) {
    const pwr = powerInputPin(view.power);
    if (pwr) left.push(pwr);
  }
  return {
    title: blockTitle(view.device),
    subtitle: powerSubtitle(view.power),
    left,
    right,
    both
  };
}
