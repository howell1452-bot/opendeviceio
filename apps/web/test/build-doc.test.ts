import { describe, expect, it } from "vitest";
import { validate } from "@opendeviceio/sdk";
import {
  buildDoc,
  polesOverridePinout,
  type ConsumptionForm,
  type PortForm,
  type PowerInputForm
} from "../app/author/build-doc";

const none: ConsumptionForm = { typical: "", max: "", standby: "", redundant: false };

function port(patch: Partial<PortForm> = {}): PortForm {
  return {
    key: 1,
    label: "COM",
    direction: "bidirectional",
    connector: "euroblock-3.5mm",
    connectorOther: "",
    count: 1,
    poleCount: "",
    pinout: "",
    poles: [],
    notes: "",
    locationFace: "",
    locationGroup: "",
    signals: [{ domain: "control", transport: "rs-232", channels: "", direction: "", balanced: false }],
    ...patch
  };
}

function doc(ports: PortForm[], power: PowerInputForm[] = [], consumption: ConsumptionForm = none) {
  return buildDoc(
    { manufacturer: "Acme", model: "Form-1", category: "", productLine: "", sku: "" },
    ports,
    power,
    consumption
  );
}

describe("buildDoc", () => {
  it("omits empty optional fields and keeps a default count of 1 out of the file", () => {
    const built = doc([port()]) as {
      ports: Record<string, unknown>[];
      power?: unknown;
    };
    expect(built.ports[0]).toEqual({
      id: "com",
      label: "COM",
      direction: "bidirectional",
      connector: "euroblock-3.5mm",
      signals: [{ domain: "control", transport: "rs-232" }]
    });
    expect(built.power).toBeUndefined();
    expect(validate(built).valid).toBe(true);
  });

  it("emits count, channels, poleCount, pinout, balanced, and power when filled", () => {
    const built = doc(
      [
        port({
          label: "ANALOG IN",
          direction: "input",
          count: 8,
          poleCount: "3",
          pinout: "balanced-audio-3",
          poles: [
            { pole: "1", function: "audio+", label: "+" },
            { pole: "2", function: "audio-", label: "-" },
            { pole: "3", function: "gnd", label: "G" }
          ],
          notes: "mic/line",
          locationFace: "rear",
          locationGroup: "inputs",
          signals: [
            {
              domain: "audio",
              transport: "analog",
              channels: "2",
              direction: "input",
              balanced: true
            }
          ]
        })
      ],
      [
        {
          key: 1,
          type: "ac",
          voltageRange: "100-240V",
          nominalVoltage: "",
          standard: "",
          connector: "iec-c14",
          frequencyHz: "50/60"
        }
      ],
      { typical: "12", max: "18", standby: "", redundant: false }
    );
    const p = (built.ports as Record<string, unknown>[])[0];
    expect(p.count).toBe(8);
    expect(p.poleCount).toBe(3);
    expect(p.pinout).toBe("balanced-audio-3");
    expect(p.poles).toBeUndefined();
    expect(p.notes).toBe("mic/line");
    expect(p.location).toEqual({ face: "rear", group: "inputs" });
    expect(p.signals).toEqual([
      { domain: "audio", transport: "analog", channels: 2, direction: "input", balanced: true }
    ]);
    expect(built.power).toEqual({
      inputs: [{ type: "ac", voltageRange: "100-240V", connector: "iec-c14", frequencyHz: "50/60" }],
      consumptionWatts: { typical: 12, max: 18 }
    });
    const result = validate(built);
    expect(result.valid).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it("writes poles[] over a pinout when a pin row differs, and warns", () => {
    const rows = [
      { pole: "1", function: "tx", label: "XMIT" },
      { pole: "2", function: "rx", label: "RX" },
      { pole: "3", function: "gnd", label: "GND" }
    ];
    const form = port({ pinout: "rs232-3", poleCount: "3", poles: rows });
    expect(polesOverridePinout(form)).toBe(true);
    const built = doc([form]);
    const p = (built.ports as { pinout: string; poles: { label: string }[] }[])[0];
    expect(p.pinout).toBe("rs232-3");
    expect(p.poles[0].label).toBe("XMIT");
    const result = validate(built);
    expect(result.valid).toBe(true);
    expect(result.warnings.map((w) => w.keyword)).toEqual(["pinout-override"]);
  });

  it("keeps custom pins when the pinout is cleared", () => {
    const built = doc([
      port({
        pinout: "",
        poles: [
          { pole: "1", function: "tx", label: "TX" },
          { pole: "2", function: "rx", label: "RX" }
        ]
      })
    ]);
    const p = (built.ports as { pinout?: string; poles: unknown[] }[])[0];
    expect(p.pinout).toBeUndefined();
    expect(p.poles).toHaveLength(2);
    expect(validate(built).valid).toBe(true);
  });

  it("does not emit balanced on a non-audio signal", () => {
    const built = doc([
      port({
        signals: [
          { domain: "control", transport: "gpio", channels: "", direction: "", balanced: true }
        ]
      })
    ]);
    const sig = (built.ports as { signals: Record<string, unknown>[] }[])[0].signals[0];
    expect(sig.balanced).toBeUndefined();
    expect(validate(built).valid).toBe(true);
  });

  it("emits standby and redundant without a power input", () => {
    const built = doc([], [], { typical: "", max: "", standby: "0.5", redundant: true });
    expect(built.power).toEqual({
      consumptionWatts: { standby: 0.5 },
      redundant: true
    });
    expect((built.ports as unknown[]).length).toBe(0);
  });
});
