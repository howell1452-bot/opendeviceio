import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parse, type OdioDevice } from "@opendeviceio/sdk";
import { expandConnectors, countedLabel, pinInstances } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const examplesDir = resolve(here, "../../../examples");

function loadDevice(name: string): OdioDevice {
  return parse(readFileSync(join(examplesDir, name), "utf8"));
}

describe("expandConnectors — shared per-connector model", () => {
  it("collapses a multi-signal connector to one terminal typed by the primary (by priority)", () => {
    // Synthetic device: one connector carrying audio + control + video. The
    // primary must be video (highest priority), the rest summarized in carries.
    const device = {
      $schema: "https://opendeviceio.org/schema/v0.1/device.schema.json",
      odioVersion: "0.1.0",
      id: "test/priority",
      device: { manufacturer: "Test", model: "PRIORITY-1", category: "av/switcher/matrix" },
      ports: [
        {
          id: "multi",
          label: "MULTI",
          direction: "bidirectional",
          connector: "hdmi-type-a",
          signals: [
            { domain: "audio", transport: "analog" },
            { domain: "control", transport: "rs-232" },
            { domain: "video", transport: "hdmi" }
          ]
        }
      ]
    } as unknown as OdioDevice;

    const terms = expandConnectors(device);
    expect(terms.length).toBe(1);
    expect(terms[0].primaryDomain).toBe("video");
    expect(terms[0].primaryTransport).toBe("hdmi");
    // Non-primary flows summarized (order-preserving, distinct).
    expect(terms[0].carries).toContain("analog");
    expect(terms[0].carries).toContain("rs-232");
  });

  it("count-expands a connector into one terminal per physical instance", () => {
    const terms = expandConnectors(loadDevice("lightware-ucx-4x2-hc60d.odio"));
    const hdmiIn = terms.filter((t) => t.section === "HDMI IN");
    expect(hdmiIn.length).toBe(2);
    expect(new Set(hdmiIn.map((t) => t.label))).toEqual(new Set(["HDMI IN 1", "HDMI IN 2"]));
    for (const t of hdmiIn) expect(t.primaryDomain).toBe("video");
    // ids are unique across the device.
    const ids = terms.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("folds embedded HDMI audio into the note rather than a separate terminal", () => {
    const terms = expandConnectors(loadDevice("lightware-ucx-4x2-hc60d.odio"));
    const hdmiIn = terms.filter((t) => t.section === "HDMI IN");
    for (const t of hdmiIn) {
      expect(t.primaryDomain).toBe("video");
      expect((t.notes ?? "").toLowerCase()).toContain("embedded audio");
    }
  });
});

describe("countedLabel", () => {
  it("turns a trailing numeric range into one number per unit", () => {
    expect(countedLabel("ANALOG IN 1-12", "mic-line-in", 1, 12)).toBe("ANALOG IN 1");
    expect(countedLabel("ANALOG IN 1-12", "mic-line-in", 12, 12)).toBe("ANALOG IN 12");
    expect(countedLabel("ANALOG OUT 1-8", "line-out", 3, 8)).toBe("ANALOG OUT 3");
    expect(countedLabel("COM2–3", "com2-3", 1, 2)).toBe("COM2");
    expect(countedLabel("COM2–3", "com2-3", 2, 2)).toBe("COM3");
  });

  it("appends the unit when the label has no matching range", () => {
    expect(countedLabel("GPIO", "gpio", 1, 8)).toBe("GPIO 1");
    expect(countedLabel("HDMI IN", "hdmi-in", 2, 2)).toBe("HDMI IN 2");
    expect(countedLabel("LAN", "lan", 1, 1)).toBe("LAN");
  });
});

describe("pin maps — pinout library and channels", () => {
  function portDevice(port: Record<string, unknown>): OdioDevice {
    return {
      ports: [port]
    } as unknown as OdioDevice;
  }

  it("expands a pinout-only port the same way as the equivalent poles[]", () => {
    const fromPinout = expandConnectors(
      portDevice({
        id: "com",
        label: "COM",
        direction: "bidirectional",
        connector: "euroblock-3.5mm",
        pinout: "rs232-3",
        signals: [{ domain: "control", transport: "rs-232" }]
      })
    );
    const fromPoles = expandConnectors(
      portDevice({
        id: "com",
        label: "COM",
        direction: "bidirectional",
        connector: "euroblock-3.5mm",
        poles: [
          { pole: 1, function: "tx", label: "TX" },
          { pole: 2, function: "rx", label: "RX" },
          { pole: 3, function: "gnd", label: "GND" }
        ],
        signals: [{ domain: "control", transport: "rs-232" }]
      })
    );
    expect(fromPinout).toHaveLength(1);
    expect(fromPinout[0].poles).toEqual(fromPoles[0].poles);
    expect(pinInstances(fromPinout[0], "expanded").map((t) => t.label)).toEqual(
      pinInstances(fromPoles[0], "expanded").map((t) => t.label)
    );
    expect(pinInstances(fromPinout[0], "expanded").map((t) => t.label)).toEqual([
      "COM TX",
      "COM RX",
      "COM GND"
    ]);
    expect(pinInstances(fromPinout[0], "collapsed")).toHaveLength(1);
  });

  it("uses poles[] when both pinout and poles[] are set", () => {
    const terms = expandConnectors(
      portDevice({
        id: "com",
        label: "COM",
        direction: "bidirectional",
        connector: "euroblock-3.5mm",
        pinout: "rs232-3",
        poles: [
          { pole: 1, function: "tx", label: "XMIT" },
          { pole: 2, function: "rx", label: "RECV" }
        ],
        signals: [{ domain: "control", transport: "rs-232" }]
      })
    );
    expect(pinInstances(terms[0], "expanded").map((t) => t.label)).toEqual(["COM XMIT", "COM RECV"]);
  });

  it("does not turn count=8 plus channels=8 into 64 rows", () => {
    const device = portDevice({
      id: "gpio",
      label: "GPIO",
      direction: "bidirectional",
      connector: "terminal-block",
      count: 8,
      signals: [{ domain: "control", transport: "gpio", channels: 8 }]
    });
    const terms = expandConnectors(device);
    expect(terms).toHaveLength(8);
    expect(terms.every((t) => t.channels === 8 && !t.poles)).toBe(true);
    const rows = terms.flatMap((t) => pinInstances(t, "expanded"));
    expect(rows).toHaveLength(8);
    expect(rows.map((t) => t.label)).toEqual(Array.from({ length: 8 }, (_, i) => `GPIO ${i + 1}`));
  });
});
