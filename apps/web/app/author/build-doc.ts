// Pure authoring-form → .odio document. The create form is the only caller.
// Editing an existing registry document stays in the lossless source editor
// (OdioEditor): this builder only emits fields the form understands.

import { getPinout, type PinPole } from "@opendeviceio/sdk";

export interface SignalForm {
  domain: string;
  transport: string;
  /** Blank omits the field (schema default is 1). */
  channels: string;
  /** Blank inherits the port direction. */
  direction: string;
  /** Emitted only on an audio signal, and only when true. */
  balanced: boolean;
}

export interface PoleForm {
  pole: string;
  function: string;
  label: string;
}

export interface PortForm {
  key: number;
  label: string;
  direction: string;
  connector: string;
  connectorOther: string;
  /** Identical connectors. 1 is the schema default and is omitted. */
  count: number;
  /** Blank omits poleCount. */
  poleCount: string;
  /** "" means no library pinout. */
  pinout: string;
  poles: PoleForm[];
  notes: string;
  locationFace: string;
  locationGroup: string;
  signals: SignalForm[];
}

export interface PowerInputForm {
  key: number;
  type: string;
  voltageRange: string;
  nominalVoltage: string;
  standard: string;
  connector: string;
  frequencyHz: string;
}

export interface DeviceIdentityForm {
  manufacturer: string;
  model: string;
  category: string;
  productLine: string;
  sku: string;
}

export interface ConsumptionForm {
  typical: string;
  max: string;
  standby: string;
  redundant: boolean;
}

export function slugId(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/\+/g, "-plus")
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .replace(/^([^a-z0-9])/, "p$1") || "x"
  );
}

/** Integer ≥ 1, or undefined when blank or not a usable count. */
export function optionalCount(raw: string): number | undefined {
  const t = raw.trim();
  if (!t) return undefined;
  const n = Number(t);
  if (!Number.isInteger(n) || n < 1) return undefined;
  return n;
}

function optionalWatts(raw: string): number | undefined {
  const t = raw.trim();
  if (!t) return undefined;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return n;
}

export function builtPoles(poles: PoleForm[]): PinPole[] | undefined {
  const out: PinPole[] = [];
  for (const row of poles) {
    const pole = optionalCount(row.pole);
    if (pole === undefined) continue;
    const item: PinPole = { pole };
    if (row.function.trim()) item.function = row.function.trim();
    if (row.label.trim()) item.label = row.label.trim();
    out.push(item);
  }
  return out.length > 0 ? out : undefined;
}

function samePole(a: PinPole, b: { pole: number; function: string; label: string }): boolean {
  return a.pole === b.pole && (a.function ?? "") === b.function && (a.label ?? "") === b.label;
}

/**
 * True when the form's pin rows differ from the selected template. Matching
 * rows are not written: `pinout` alone is the pin map. Differing rows are
 * written as `poles[]`, which overrides the template.
 */
export function polesOverridePinout(port: Pick<PortForm, "pinout" | "poles">): boolean {
  if (!port.pinout) return false;
  const template = getPinout(port.pinout);
  const built = builtPoles(port.poles);
  if (!template || !built) return false;
  if (built.length !== template.poles.length) return true;
  return built.some((pole, i) => !samePole(pole, template.poles[i]));
}

/** Build the .odio document from form state. Empty optional fields are omitted. */
export function buildDoc(
  device: DeviceIdentityForm,
  ports: PortForm[],
  power: PowerInputForm[],
  consumption: ConsumptionForm
): Record<string, unknown> {
  const usedIds = new Set<string>();
  const builtPorts = ports.map((p) => {
    let id = slugId(p.label || p.connector);
    while (usedIds.has(id)) id = `${id}-2`;
    usedIds.add(id);
    const port: Record<string, unknown> = {
      id,
      direction: p.direction,
      connector: p.connector,
      signals: p.signals.map((s) => {
        const sig: Record<string, unknown> = { domain: s.domain };
        if (s.transport.trim()) sig.transport = s.transport.trim();
        if (s.direction) sig.direction = s.direction;
        const channels = optionalCount(s.channels);
        if (channels !== undefined) sig.channels = channels;
        if (s.domain === "audio" && s.balanced) sig.balanced = true;
        return sig;
      })
    };
    if (p.label.trim()) port.label = p.label.trim();
    if (p.connector === "other" && p.connectorOther.trim()) port.connectorOther = p.connectorOther.trim();
    if (p.count > 1) port.count = p.count;
    const poleCount = optionalCount(p.poleCount);
    if (poleCount !== undefined) port.poleCount = poleCount;
    if (p.pinout) port.pinout = p.pinout;
    const poles = builtPoles(p.poles);
    if (poles && (!p.pinout || polesOverridePinout(p))) port.poles = poles;
    if (p.notes.trim()) port.notes = p.notes.trim();
    const location: Record<string, unknown> = {};
    if (p.locationFace) location.face = p.locationFace;
    if (p.locationGroup.trim()) location.group = p.locationGroup.trim();
    if (Object.keys(location).length > 0) port.location = location;
    return port;
  });

  const inputs = power.map((pw) => {
    const inp: Record<string, unknown> = { type: pw.type };
    if (pw.voltageRange.trim()) inp.voltageRange = pw.voltageRange.trim();
    if (pw.nominalVoltage.trim() && !Number.isNaN(Number(pw.nominalVoltage))) {
      inp.nominalVoltage = Number(pw.nominalVoltage);
    }
    if (pw.standard.trim()) inp.standard = pw.standard.trim();
    if (pw.connector.trim()) inp.connector = pw.connector.trim();
    if (pw.frequencyHz.trim()) inp.frequencyHz = pw.frequencyHz.trim();
    return inp;
  });

  const watts: Record<string, number> = {};
  const typical = optionalWatts(consumption.typical);
  const max = optionalWatts(consumption.max);
  const standby = optionalWatts(consumption.standby);
  if (typical !== undefined) watts.typical = typical;
  if (max !== undefined) watts.max = max;
  if (standby !== undefined) watts.standby = standby;

  const powerObj: Record<string, unknown> = {};
  if (inputs.length > 0) powerObj.inputs = inputs;
  if (Object.keys(watts).length > 0) powerObj.consumptionWatts = watts;
  if (consumption.redundant) powerObj.redundant = true;

  const doc: Record<string, unknown> = {
    $schema: "https://opendeviceio.org/schema/v0.1/device.schema.json",
    odioVersion: "0.1.0",
    id: `${slugId(device.manufacturer || "mfr")}/${slugId(device.model || "model")}`,
    device: {
      manufacturer: device.manufacturer,
      model: device.model,
      ...(device.category.trim() ? { category: device.category.trim() } : {}),
      ...(device.productLine.trim() ? { productLine: device.productLine.trim() } : {}),
      ...(device.sku.trim() ? { sku: device.sku.trim() } : {})
    },
    ports: builtPorts,
    ...(Object.keys(powerObj).length > 0 ? { power: powerObj } : {}),
    provenance: { generator: "opendeviceio.org/author", method: "manual" }
  };
  return doc;
}
