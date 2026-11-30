// Pinout library resolution.
//
// A port may name a template with `pinout` (an id from schema/v0.1/pinouts.json).
// Resolving that id yields the same shape as `poles[]`, so drawing and export
// code can share one path. A present `poles[]` array is a full override — it is
// not merged with the template. This module does not infer a pinout from
// transport, balanced, or poleCount.

import { PINOUTS, type PinoutEntry } from "./pinouts-data.js";

export {
  PINOUT_LIBRARY_VERSION,
  PINOUTS,
  type PinoutEntry,
  type PinoutPole
} from "./pinouts-data.js";

/** One resolved pole. Same members as a `port.poles[]` item. */
export interface PinPole {
  pole: number;
  function?: string;
  label?: string;
}

export interface ResolvedPinout {
  /** Effective pin map. Same shape as `port.poles[]`. */
  poles: PinPole[];
  /** `poles` when the port supplied the map; `pinout` when the library did. */
  source: "poles" | "pinout";
  /** Library id, when the port named one (even if `poles[]` overrode it). */
  pinoutId?: string;
  /** True when the port named a pinout and also supplied `poles[]`. */
  overridden: boolean;
}

/** Non-fatal note. A document can be schema-valid and still carry these. */
export interface PinoutWarning {
  path: string;
  keyword: string;
  message: string;
  params: Record<string, unknown>;
}

const byId = new Map<string, PinoutEntry>(PINOUTS.map((entry) => [entry.id, entry]));

/** Every template, in library order. */
export function listPinouts(): readonly PinoutEntry[] {
  return PINOUTS;
}

/** The template for `id`, or undefined when the id is not in the library. */
export function getPinout(id: string): PinoutEntry | undefined {
  return byId.get(id);
}

export function isKnownPinout(id: string): boolean {
  return byId.has(id);
}

function clonePoles(poles: readonly unknown[]): PinPole[] {
  const out: PinPole[] = [];
  for (const item of poles) {
    if (!item || typeof item !== "object") continue;
    const rec = item as { pole?: unknown; function?: unknown; label?: unknown };
    if (typeof rec.pole !== "number" || !Number.isInteger(rec.pole) || rec.pole < 1) continue;
    const pole: PinPole = { pole: rec.pole };
    if (typeof rec.function === "string") pole.function = rec.function;
    if (typeof rec.label === "string") pole.label = rec.label;
    out.push(pole);
  }
  return out;
}

/**
 * Resolve the effective pin map for a port.
 *
 * Order: a present `poles[]` array wins (full override, including an empty
 * array); otherwise a known `pinout` id expands to that template's poles;
 * otherwise there is no pin map. Unknown ids and missing fields yield
 * `undefined` here — schema validation reports the unknown id. Nothing is
 * inferred from `poleCount` or signal transport.
 */
export function resolvePinout(
  port:
    | {
        pinout?: string | null;
        poles?: readonly unknown[] | null;
      }
    | null
    | undefined
): ResolvedPinout | undefined {
  if (!port) return undefined;
  const pinoutId =
    typeof port.pinout === "string" && port.pinout.length > 0 ? port.pinout : undefined;
  if (Array.isArray(port.poles)) {
    return {
      poles: clonePoles(port.poles),
      source: "poles",
      pinoutId,
      overridden: pinoutId !== undefined
    };
  }
  if (!pinoutId) return undefined;
  const template = byId.get(pinoutId);
  if (!template) return undefined;
  return {
    poles: clonePoles(template.poles),
    source: "pinout",
    pinoutId,
    overridden: false
  };
}

/**
 * Warnings for ports that set both `pinout` and `poles[]`. The document stays
 * valid; `poles[]` is the map that tools must use.
 *
 * Walks the whole value so inline ports on a bundle component are covered.
 */
export function pinoutWarnings(value: unknown): PinoutWarning[] {
  const out: PinoutWarning[] = [];
  walk(value, "", out, new Set());
  return out;
}

function walk(
  value: unknown,
  path: string,
  out: PinoutWarning[],
  seen: Set<object>
): void {
  if (!value || typeof value !== "object") return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) walk(value[i], `${path}/${i}`, out, seen);
    return;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.pinout === "string" && Array.isArray(obj.poles)) {
    out.push({
      path: `${path}/poles`,
      keyword: "pinout-override",
      message: `poles[] overrides pinout "${obj.pinout}"; the template is not applied`,
      params: { pinout: obj.pinout, known: byId.has(obj.pinout) }
    });
  }
  for (const [key, child] of Object.entries(obj)) {
    if (child && typeof child === "object") walk(child, `${path}/${key}`, out, seen);
  }
}
