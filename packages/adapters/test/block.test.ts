import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parse, type OdioDevice } from "@opendeviceio/sdk";
import {
  buildBlockModel,
  buildDeviceProgram,
  buildDeviceProgramPair,
  BIDI_TYPE_TAG,
  type BlockDeviceView
} from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const examplesDir = resolve(here, "../../../examples");

function loadDevice(name: string): OdioDevice {
  return parse(readFileSync(join(examplesDir, name), "utf8"));
}

/** Minimal block-model view: one input, one output, one bidirectional. */
function trioView(): BlockDeviceView {
  return {
    device: { manufacturer: "Acme", model: "TRIO-1" },
    ports: [
      {
        id: "hdmi-in",
        label: "HDMI IN",
        direction: "input",
        connector: "hdmi-type-a",
        signals: [{ domain: "video", transport: "hdmi" }]
      },
      {
        id: "hdmi-out",
        label: "HDMI OUT",
        direction: "output",
        connector: "hdmi-type-a",
        signals: [{ domain: "video", transport: "hdmi" }]
      },
      {
        id: "dante",
        label: "Dante",
        direction: "bidirectional",
        connector: "rj45",
        signals: [{ domain: "audio", transport: "dante" }]
      }
    ]
  } as unknown as BlockDeviceView;
}

describe("buildBlockModel — side assignment", () => {
  it("puts inputs on the left, outputs on the right, and bidis in both", () => {
    const model = buildBlockModel(trioView());
    expect(model.left.map((p) => p.name)).toEqual(["HDMI IN"]);
    expect(model.right.map((p) => p.name)).toEqual(["HDMI OUT"]);
    expect(model.both.map((p) => p.name)).toEqual(["Dante"]);
    expect(model.both[0].direction).toBe("bidirectional");
    expect(model.both[0].type).toBe("RJ45");
    expect(model.left[0].type).toBe("HDMI");
    expect(model.right[0].type).toBe("HDMI");
  });

  it("does not park bidirectional ports on the output side alone", () => {
    const model = buildBlockModel(loadDevice("extron-dtp2-t-211.odio"));
    const rightNames = model.right.map((p) => p.name);
    const bothNames = model.both.map((p) => p.name);
    expect(rightNames).not.toContain("RS-232");
    expect(bothNames).toContain("RS-232");
    const rs = model.both.find((p) => p.name === "RS-232");
    expect(rs?.type).toBe("EURO");
    expect(rs?.direction).toBe("bidirectional");
  });
});

describe("buildDeviceProgram — bidirectional terminals on both edges", () => {
  it("emits a left and a right connection at the same Y for each bidi port", () => {
    const program = buildDeviceProgram({ ...trioView(), id: "acme/trio-1" });
    expect(program.identity).toEqual({
      manufacturer: "Acme",
      model: "TRIO-1",
      odioId: "acme/trio-1"
    });

    const connections = program.ops.filter((op) => op.op === "connection");
    const dante = connections.filter((op) => op.op === "connection" && op.label === "Dante");
    expect(dante).toHaveLength(2);

    const left = dante.find((op) => op.op === "connection" && op.x < 0);
    const right = dante.find((op) => op.op === "connection" && op.x > program.width);
    expect(left).toBeDefined();
    expect(right).toBeDefined();
    expect(left!.y).toBe(right!.y);

    const hdmiIn = connections.filter((op) => op.op === "connection" && op.label === "HDMI IN");
    const hdmiOut = connections.filter((op) => op.op === "connection" && op.label === "HDMI OUT");
    expect(hdmiIn).toHaveLength(1);
    expect(hdmiOut).toHaveLength(1);
    expect(hdmiIn[0].op === "connection" && hdmiIn[0].x < 0).toBe(true);
    expect(hdmiOut[0].op === "connection" && hdmiOut[0].x > program.width).toBe(true);

    const bidiText = program.ops.filter((op) => op.op === "text" && op.value === BIDI_TYPE_TAG);
    // BIDI tag is drawn outside, on both sides.
    expect(bidiText).toHaveLength(2);
    expect(bidiText.every((op) => op.op === "text" && (op.x < 0 || op.x > program.width))).toBe(true);

    const outsideTypes = program.ops.filter(
      (op) => op.op === "text" && (op.value === "HDMI" || op.value === "RJ45")
    );
    expect(outsideTypes.length).toBeGreaterThanOrEqual(4); // 2 HDMI + 2 Dante typelines
    expect(outsideTypes.every((op) => op.op === "text" && (op.x < 0 || op.x > program.width))).toBe(true);

    const body = program.ops.find((op) => op.op === "rect");
    expect(body?.op === "rect" && body.cornerRadius).toBeGreaterThan(0);

    const tags = (program.fields ?? []).map((f) => f.tag);
    expect(tags).toEqual([
      "MANUFACTURER",
      "MODEL",
      "SYSTEM_ID",
      "LOCATION",
      "POWER",
      "MOUNT_STYLE",
      "NOTES",
      "ODIO_ID"
    ]);
    const byTag = Object.fromEntries((program.fields ?? []).map((f) => [f.tag, f]));
    expect(byTag.MANUFACTURER.value).toBe("Acme");
    expect(byTag.MODEL.value).toBe("TRIO-1");
    expect(byTag.ODIO_ID.value).toBe("acme/trio-1");
    expect(byTag.SYSTEM_ID.visible).toBe(true);
    expect(byTag.SYSTEM_ID.align).toBe("center");
    expect(byTag.LOCATION.visible).toBe(true);
    expect(byTag.LOCATION.align).toBe("left");
    expect(byTag.MOUNT_STYLE.visible).toBe(true);
    expect(byTag.MOUNT_STYLE.align).toBe("right");
    expect(byTag.POWER.visible).toBe(true);
    expect(byTag.POWER.align).toBe("center");
    // POWER sits in the footer with LOCATION / MOUNT_STYLE, not on the system-id row.
    expect(byTag.POWER.y).toBe(byTag.LOCATION.y);
    expect(byTag.SYSTEM_ID.y).toBeGreaterThan(byTag.POWER.y);
    expect(byTag.NOTES.visible).toBe(false);
  });
});

describe("power pin and connector abbreviations", () => {
  it("adds a left-side power pin when the device has power.inputs but no power port", () => {
    const model = buildBlockModel(loadDevice("extron-dtp2-t-211.odio"));
    const pwr = model.left.find((p) => p.name.includes("PWR"));
    expect(pwr).toBeDefined();
    expect(pwr?.name).toBe("12VDC PWR");
    expect(pwr?.type).toBe("DCB");
    expect(pwr?.direction).toBe("input");
  });

  it("does not duplicate a power pin when a power-domain port already exists", () => {
    const model = buildBlockModel(loadDevice("lightware-ucx-4x2-hc60d.odio"));
    const pwrs = model.left.filter((p) => /pwr|dc in/i.test(p.name));
    // Lightware already has "DC IN (24V)" as an input port.
    expect(pwrs.filter((p) => p.name.includes("PWR")).length).toBe(0);
    expect(model.left.some((p) => p.name.startsWith("DC IN"))).toBe(true);
  });

  it("abbreviates hd15-vga as HD15 and HDMI as HDMI", () => {
    const model = buildBlockModel(loadDevice("extron-dtp2-t-211.odio"));
    const vga = model.left.find((p) => p.name.includes("VGA"));
    expect(vga?.type).toBe("HD15");
    const hdmi = model.left.find((p) => p.name.includes("HDMI"));
    expect(hdmi?.type).toBe("HDMI");
  });
});

describe("collapsed vs expanded pins", () => {
  it("keeps eight GPIO connections as one line each when there is no pin map", () => {
    const device = loadDevice("generic-dsp-8gpio.odio");
    const collapsed = buildBlockModel(device, { pinView: "collapsed" });
    const expanded = buildBlockModel(device, { pinView: "expanded" });
    const names = (model: ReturnType<typeof buildBlockModel>) =>
      [...model.left, ...model.right, ...model.both].filter((p) => p.name.startsWith("GPIO")).map((p) => p.name);
    const expected = Array.from({ length: 8 }, (_, i) => `GPIO ${i + 1}`);
    // count: 8 is eight connectors. No poles[] and no pinout, so expanded does not split pins.
    expect(names(collapsed)).toEqual(expected);
    expect(names(expanded)).toEqual(expected);
    const pair = buildDeviceProgramPair({
      device: device.device,
      ports: device.ports,
      power: device.power,
      id: device.id
    });
    expect(pair.expandable).toBe(false);
  });

  it("labels count-expanded analog ports ANALOG IN 1, not ANALOG IN 1-12 1", () => {
    const collapsed = buildBlockModel(loadDevice("generic-dsp-8gpio.odio"), { pinView: "collapsed" });
    const names = collapsed.left.filter((p) => p.name.startsWith("ANALOG IN")).map((p) => p.name);
    expect(names).toEqual(Array.from({ length: 12 }, (_, i) => `ANALOG IN ${i + 1}`));
  });

  it("expands a pole-mapped RS-232 into TX/RX/GND rows", () => {
    const expanded = buildBlockModel(loadDevice("extron-dtp2-t-211.odio"), { pinView: "expanded" });
    const rs = [...expanded.left, ...expanded.right, ...expanded.both].filter((p) =>
      p.name.includes("RS-232")
    );
    expect(rs.map((p) => p.name)).toEqual(["RS-232 TX", "RS-232 RX", "RS-232 GND"]);
  });

  it("does not explode a 3-pole analog euroblock that has channels=1 and no poles map", () => {
    const collapsed = buildBlockModel(loadDevice("generic-dsp-8gpio.odio"), { pinView: "collapsed" });
    const expanded = buildBlockModel(loadDevice("generic-dsp-8gpio.odio"), { pinView: "expanded" });
    // ANALOG IN 1-12 is count-expanded to 12 connectors, not 12×3 pins.
    expect(collapsed.left.filter((p) => p.name.startsWith("ANALOG IN")).map((p) => p.name)).toEqual(
      Array.from({ length: 12 }, (_, i) => `ANALOG IN ${i + 1}`)
    );
    expect(expanded.left.filter((p) => p.name.startsWith("ANALOG IN")).length).toBe(12);
  });

  it("expands pinout unbalanced-audio-2 the same as an explicit +/− map, and leaves a bare 2-pole jack as one line", () => {
    const bare = {
      device: { manufacturer: "Acme", model: "AOUT" },
      ports: [
        {
          id: "aout",
          label: "ANALOG OUT",
          direction: "output",
          connector: "euroblock-3.5mm",
          poleCount: 2,
          signals: [{ domain: "audio", transport: "analog" }]
        }
      ]
    } as unknown as BlockDeviceView;
    const named = {
      ...bare,
      ports: [{ ...bare.ports[0], pinout: "unbalanced-audio-2" }]
    } as unknown as BlockDeviceView;
    const explicit = {
      ...bare,
      ports: [
        {
          ...bare.ports[0],
          poles: [
            { pole: 1, function: "audio+", label: "+" },
            { pole: 2, function: "audio-", label: "-" }
          ]
        }
      ]
    } as unknown as BlockDeviceView;

    const bareRows = (view: BlockDeviceView) =>
      buildBlockModel(view, { pinView: "expanded" }).right.map((p) => p.name);
    expect(buildBlockModel(bare, { pinView: "collapsed" }).right.map((p) => p.name)).toEqual(["ANALOG OUT"]);
    expect(bareRows(bare)).toEqual(["ANALOG OUT"]);
    expect(bareRows(named)).toEqual(bareRows(explicit));
    expect(bareRows(named)).toEqual(["ANALOG OUT +", "ANALOG OUT -"]);
  });

  it("does not multiply a Core 8 Flex-shaped count and channels into 64 rows", () => {
    const view = {
      device: { manufacturer: "QSC", model: "Core 8 Flex" },
      ports: [
        {
          id: "gpio",
          label: "GPIO",
          direction: "bidirectional",
          connector: "terminal-block",
          count: 8,
          signals: [{ domain: "control", transport: "gpio", channels: 8 }]
        }
      ]
    } as unknown as BlockDeviceView;
    const collapsed = buildBlockModel(view, { pinView: "collapsed" });
    const expanded = buildBlockModel(view, { pinView: "expanded" });
    const names = (model: ReturnType<typeof buildBlockModel>) => model.both.map((p) => p.name);
    const expected = Array.from({ length: 8 }, (_, i) => `GPIO ${i + 1}`);
    expect(names(collapsed)).toEqual(expected);
    expect(names(expanded)).toEqual(expected);
    expect(names(expanded)).toHaveLength(8);
  });
});
