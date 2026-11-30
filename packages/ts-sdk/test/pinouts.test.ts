import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  validate,
  parse,
  deviceSchema,
  getPinout,
  listPinouts,
  resolvePinout,
  PINOUTS,
  PINOUT_LIBRARY_VERSION,
  type OdioDevice
} from "../src/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const examplesDir = path.resolve(here, "..", "..", "..", "examples");

function loadDevice(name: string): OdioDevice {
  return parse(readFileSync(path.join(examplesDir, name), "utf8"));
}

function deviceWith(port: Record<string, unknown>) {
  return {
    odioVersion: "0.1.0",
    id: "acme/pinout-fixture",
    device: { manufacturer: "Acme", model: "Pinout Fixture" },
    ports: [
      {
        id: "p",
        direction: "bidirectional",
        connector: "euroblock-3.5mm",
        signals: [{ domain: "control", transport: "rs-232" }],
        ...port
      }
    ]
  };
}

describe("pinout library", () => {
  it("ships the accepted starter ids, including rs232-5", () => {
    expect(PINOUT_LIBRARY_VERSION).toBe("0.1.0");
    expect(listPinouts().map((p) => p.id)).toEqual([
      "balanced-audio-3",
      "balanced-audio-5",
      "unbalanced-audio-2",
      "rs232-3",
      "rs232-5",
      "relay-2",
      "relay-3"
    ]);
  });

  it("keeps the schema enum and the poleCount rules aligned with the library", () => {
    const defs = deviceSchema.$defs as {
      pinoutId: { enum: string[] };
      port: {
        allOf: {
          if?: { properties?: { pinout?: { const?: string } }; required?: string[] };
          then?: { properties?: { poleCount?: { const?: number } } };
        }[];
      };
    };
    expect([...defs.pinoutId.enum]).toEqual(PINOUTS.map((p) => p.id));
    const checked = defs.port.allOf.filter((rule) => rule.if?.properties?.pinout?.const);
    expect(checked).toHaveLength(PINOUTS.length);
    for (const rule of checked) {
      const id = rule.if?.properties?.pinout?.const ?? "";
      expect(rule.then?.properties?.poleCount?.const).toBe(getPinout(id)?.poles.length);
    }
  });

  it("resolves a known pinout to the documented poles", () => {
    const resolved = resolvePinout({ pinout: "rs232-3" });
    expect(resolved).toEqual({
      source: "pinout",
      pinoutId: "rs232-3",
      overridden: false,
      poles: [
        { pole: 1, function: "tx", label: "TX" },
        { pole: 2, function: "rx", label: "RX" },
        { pole: 3, function: "gnd", label: "GND" }
      ]
    });
    expect(resolvePinout({ pinout: "balanced-audio-3" })?.poles.map((p) => p.label)).toEqual([
      "+",
      "-",
      "G"
    ]);
    expect(resolvePinout({ pinout: "balanced-audio-5" })?.poles.map((p) => p.label)).toEqual([
      "L+",
      "L-",
      "G",
      "R+",
      "R-"
    ]);
    expect(resolvePinout({ pinout: "unbalanced-audio-2" })?.poles.map((p) => p.function)).toEqual([
      "audio+",
      "audio-"
    ]);
    expect(resolvePinout({ pinout: "rs232-5" })?.poles.map((p) => p.function)).toEqual([
      "tx",
      "rx",
      "gnd",
      "rts",
      "cts"
    ]);
    expect(resolvePinout({ pinout: "relay-2" })?.poles.map((p) => p.label)).toEqual(["NO", "COM"]);
    expect(resolvePinout({ pinout: "relay-3" })?.poles.map((p) => p.label)).toEqual([
      "NO",
      "NC",
      "COM"
    ]);
  });

  it("does not infer a pinout from transport and poleCount", () => {
    expect(
      resolvePinout({
        poleCount: 3,
        signals: [{ domain: "control", transport: "rs-232" }]
      } as { pinout?: string })
    ).toBeUndefined();
    expect(resolvePinout({})).toBeUndefined();
    expect(resolvePinout({ pinout: "not-a-pinout" })).toBeUndefined();
  });
});

describe("pinout validation", () => {
  it("accepts a known pinout and a matching poleCount", () => {
    const result = validate(deviceWith({ pinout: "balanced-audio-3", poleCount: 3 }));
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("accepts a pinout with poleCount omitted", () => {
    const result = validate(deviceWith({ pinout: "rs232-5" }));
    expect(result.valid).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it("rejects an unknown pinout id", () => {
    const result = validate(deviceWith({ pinout: "gpio-8" }));
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.path.endsWith("/pinout") && e.keyword === "enum")).toBe(
      true
    );
  });

  it("rejects a poleCount that does not match the template length", () => {
    const result = validate(deviceWith({ pinout: "balanced-audio-3", poleCount: 5 }));
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.path.endsWith("/poleCount"))).toBe(true);
  });

  it("lets poles[] override pinout and warns", () => {
    const custom = [
      { pole: 1, function: "gnd", label: "G" },
      { pole: 2, function: "tx", label: "TX" },
      { pole: 3, function: "rx", label: "RX" }
    ];
    const doc = deviceWith({ pinout: "rs232-3", poles: custom });
    const result = validate(doc);
    expect(result.valid).toBe(true);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0].keyword).toBe("pinout-override");
    expect(result.warnings[0].path).toBe("/ports/0/poles");
    expect(result.warnings[0].params).toMatchObject({ pinout: "rs232-3", known: true });

    const resolved = resolvePinout(doc.ports[0]);
    expect(resolved?.source).toBe("poles");
    expect(resolved?.overridden).toBe(true);
    expect(resolved?.pinoutId).toBe("rs232-3");
    expect(resolved?.poles).toEqual(custom);
  });

  it("treats an empty poles[] as an override, not as the template", () => {
    const resolved = resolvePinout({ pinout: "relay-2", poles: [] });
    expect(resolved).toEqual({
      poles: [],
      source: "poles",
      pinoutId: "relay-2",
      overridden: true
    });
  });

  it("still validates documents that do not set pinout", () => {
    const raw = JSON.parse(
      readFileSync(path.join(examplesDir, "extron-dtp2-t-211.odio"), "utf8")
    ) as { ports: { pinout?: string }[] };
    expect(raw.ports.every((p) => p.pinout === undefined)).toBe(true);
    const result = validate(raw);
    expect(result.valid).toBe(true);
    expect(result.warnings).toEqual([]);
  });
});

describe("generic-dsp-8gpio example", () => {
  const dsp = loadDevice("generic-dsp-8gpio.odio");
  const gpio = dsp.ports.find((p) => p.id === "gpio");

  it("models GPIO as 8 separate connections, not one 10-pole channels=8 block", () => {
    expect(gpio).toBeDefined();
    expect(gpio?.count).toBe(8);
    expect(gpio?.poleCount).toBeUndefined();
    expect(gpio?.poles).toBeUndefined();
    expect(gpio?.pinout).toBeUndefined();
    const control = gpio?.signals.find((s) => s.domain === "control") as
      | { transport?: string; channels?: number }
      | undefined;
    expect(control?.transport).toBe("gpio");
    expect(control?.channels ?? 1).toBe(1);
    expect(gpio?.signals.some((s) => s.domain === "power")).toBe(false);
  });
});
