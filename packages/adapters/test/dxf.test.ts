import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parse, type OdioDevice } from "@opendeviceio/sdk";
import {
  DxfAdapter,
  buildDevicePrograms,
  BIDI_TYPE_TAG,
  LAYER_BODY,
  LAYER_PIN,
  LAYER_TEXT,
  LAYER_ATTR,
  LAYER_CONN_TYPE,
  COLOR_BYLAYER,
  DXF_LAYERS
} from "../src/index.js";
import { deviceAttributes, attributeFlags, patchAttributeRecords } from "../src/dxf.js";

const here = dirname(fileURLToPath(import.meta.url));
const examplesDir = resolve(here, "../../../examples");

function loadDevice(name: string): OdioDevice {
  return parse(readFileSync(join(examplesDir, name), "utf8"));
}
function loadRaw(rel: string): OdioDevice {
  return JSON.parse(readFileSync(join(examplesDir, rel), "utf8")) as OdioDevice;
}

function runDxf(device: OdioDevice): string {
  const result = DxfAdapter.export(device);
  return result.files[0].content ?? "";
}

/** Count entity records of a given type ("  0\r\nTYPE" → exact-line match). */
function countEntities(dxf: string, type: string): number {
  const lines = dxf.split(/\r?\n/);
  let n = 0;
  for (const l of lines) if (l === type) n++;
  return n;
}

// @tarikjabiri/dxf always emits two standard blocks (*Model_Space and
// *Paper_Space) in addition to any device blocks we define, so the number of
// device blocks is the total BLOCK record count minus 2.
function deviceBlockCount(dxf: string): number {
  return countEntities(dxf, "BLOCK") - 2;
}

describe("DXF adapter — structure", () => {
  it("emits the required DXF section markers, the 2013 version, and EOF", () => {
    const dxf = runDxf(loadDevice("lightware-ucx-4x2-hc60d.odio"));
    expect(dxf).toContain("SECTION");
    expect(dxf).toContain("HEADER");
    expect(dxf).toContain("TABLES");
    expect(dxf).toContain("BLOCKS");
    expect(dxf).toContain("ENTITIES");
    expect(dxf).toContain("ENDSEC");
    // AutoCAD 2013 DXF format (AC1027) — opened natively by AutoCAD 2018.
    expect(dxf).toContain("$ACADVER");
    expect(dxf).toContain("AC1027");
    // EOF must be the terminating record.
    expect(dxf.trimEnd().endsWith("EOF")).toBe(true);
    // A real device BLOCK definition + an INSERT of it.
    expect(deviceBlockCount(dxf)).toBeGreaterThanOrEqual(1);
    expect(countEntities(dxf, "INSERT")).toBeGreaterThanOrEqual(1);
  });

  it("includes the manufacturer and model as header attributes", () => {
    const dxf = runDxf(loadDevice("lightware-ucx-4x2-hc60d.odio"));
    expect(dxf).toContain("Lightware");
    expect(dxf).toContain("UCX-4x2-HC60D");
  });

  it("emits a TEXT entity per connector (title + one label per expanded terminal)", () => {
    const dxf = runDxf(loadDevice("lightware-ucx-4x2-hc60d.odio"));
    const texts = countEntities(dxf, "TEXT");
    // Title (+ optional power subtitle) plus a two-line label (name + connector
    // type) per terminal; UCX expands to >15 ports, so well over 15 TEXT entities.
    expect(texts).toBeGreaterThan(15);
    // Each terminal renders a name line and a connector-type line (AVCAD style):
    // the port name "HDMI IN 1" over the connector "HDMI".
    expect(dxf).toContain("HDMI IN 1");
    expect(dxf).toContain("Dante");
  });

  it("emits a terminal CIRCLE + stub LINE per connector", () => {
    const dxf = runDxf(loadDevice("lightware-ucx-4x2-hc60d.odio"));
    expect(countEntities(dxf, "CIRCLE")).toBeGreaterThan(10);
    expect(countEntities(dxf, "LINE")).toBeGreaterThan(10);
  });

  it("bundle yields one device BLOCK + INSERT per leaf device instance", () => {
    const dxf = runDxf(loadRaw("bundles/crestron-uc-cx100-t-wm.odio"));
    // 5 device models; one leaf has quantity 2 -> at least 5 device blocks.
    expect(deviceBlockCount(dxf)).toBeGreaterThanOrEqual(5);
    // One INSERT per device block we defined.
    expect(countEntities(dxf, "INSERT")).toBe(deviceBlockCount(dxf));
    // Cables listed as CABLE: text annotations.
    expect(dxf).toContain("CABLE:");
    expect(dxf.trimEnd().endsWith("EOF")).toBe(true);
  });

  it("throws on invalid documents", () => {
    expect(() => DxfAdapter.export({ not: "a device" } as unknown as OdioDevice)).toThrow();
  });
});

/** Collect the value of group `code` immediately after each entity of `type`. */
function entityTags(dxf: string, type: string, groupCode: string): string[] {
  const lines = dxf.split(/\r?\n/);
  const tags: string[] = [];
  let inEntity = false;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    const value = lines[i + 1].trim();
    if (code === "0") {
      inEntity = value === type;
      continue;
    }
    if (inEntity && code === groupCode) tags.push(value);
  }
  return tags;
}

function group70ForTag(dxf: string, entityType: string, tag: string): string | undefined {
  const lines = dxf.split(/\r?\n/);
  let entity: string | null = null;
  let currentTag: string | null = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    const value = lines[i + 1].trim();
    if (code === "0") {
      entity = value;
      currentTag = null;
      continue;
    }
    if (entity !== entityType) continue;
    if (code === "2") currentTag = value;
    if (code === "70" && currentTag === tag) return value;
  }
  return undefined;
}

describe("DXF adapter — bidirectional ports and block attributes", () => {
  const extron = loadDevice("extron-dtp2-t-211.odio");

  it("writes BIDI on both sides and keeps exclusive I/O on one side", () => {
    const dxf = runDxf(extron);
    // Type-line tag is ASCII so it survives dxfText sanitising.
    const bidiHits = dxf.split(BIDI_TYPE_TAG).length - 1;
    expect(bidiHits).toBeGreaterThanOrEqual(2);
    expect(dxf).toContain("RS-232");
    expect(dxf).toContain("HDMI INPUT");
    expect(dxf).toContain("DTP2 OUTPUT");
    expect(dxf).toContain("HDMI");
    expect(dxf).not.toContain("HDMIf");
  });

  it("emits ATTDEFs on the block and matching ATTRIBs on the INSERT", () => {
    const dxf = runDxf(extron);
    const expected = deviceAttributes(buildDevicePrograms(extron).programs[0]);
    const tags = expected.map((a) => a.tag);

    const attdefs = entityTags(dxf, "ATTDEF", "2");
    const attribs = entityTags(dxf, "ATTRIB", "2");
    // Each defined device block (collapsed, and _EXPANDED when present) has a full ATTDEF set.
    expect(attdefs.length % tags.length).toBe(0);
    expect(attdefs.length).toBeGreaterThanOrEqual(tags.length);
    for (let i = 0; i < attdefs.length; i += tags.length) {
      expect(attdefs.slice(i, i + tags.length)).toEqual(tags);
    }
    // Only the inserted block (default: collapsed) carries ATTRIBs.
    expect(attribs).toEqual(tags);

    // INSERT attributes-follow flag (group 66) is 1.
    const insertFlags = entityTags(dxf, "INSERT", "66");
    expect(insertFlags.length).toBeGreaterThanOrEqual(1);
    expect(insertFlags.every((v) => v === "1")).toBe(true);

    // Prefills.
    expect(dxf).toContain("Extron");
    expect(dxf).toContain("DTP2 T 211");
    expect(dxf).toContain("extron/dtp2-t-211@a");

    // Flags: visible SYSTEM_ID = 0; visible+preset MODEL = 8; invisible NOTES = 1;
    // invisible+preset ODIO_ID = 9.
    expect(group70ForTag(dxf, "ATTDEF", "SYSTEM_ID")).toBe("0");
    expect(group70ForTag(dxf, "ATTRIB", "LOCATION")).toBe("0");
    expect(group70ForTag(dxf, "ATTDEF", "MOUNT_STYLE")).toBe("0");
    expect(group70ForTag(dxf, "ATTDEF", "POWER")).toBe("0");
    expect(group70ForTag(dxf, "ATTDEF", "NOTES")).toBe(String(attributeFlags({ visible: false, preset: false })));
    expect(group70ForTag(dxf, "ATTDEF", "MODEL")).toBe(String(attributeFlags({ visible: true, preset: true })));
    expect(group70ForTag(dxf, "ATTRIB", "ODIO_ID")).toBe(String(attributeFlags({ visible: false, preset: true })));

    // Power is prefilled from the .odio power data and still editable.
    expect(dxf).toContain("12 VDC");
    expect(dxf).toContain("W");

    // Prompts (group 3) on ATTDEFs are human-readable, not blank.
    const prompts = entityTags(dxf, "ATTDEF", "3");
    expect(prompts).toContain("System ID");
    expect(prompts).toContain("Location");
    expect(prompts).toContain("Mount Style");
    expect(prompts).toContain("Power");
    expect(prompts).toContain("OpenDeviceIO ID");

    // A single SEQEND closes the ATTRIB run (library would otherwise emit one per attrib).
    const seqends = countEntities(dxf, "SEQEND");
    expect(seqends).toBe(1);
  });

  it("patchAttributeRecords rewrites prompt and flag groups", () => {
    const snippet = [
      "  0",
      "ATTDEF",
      "  3",
      "",
      "  2",
      "NOTES",
      " 70",
      "0",
      "  0",
      "ATTRIB",
      "  2",
      "NOTES",
      " 70",
      "0",
      "  0",
      "ENDSEC"
    ].join("\n");
    const patched = patchAttributeRecords(snippet, [
      { tag: "NOTES", prompt: "Notes", value: "", visible: false, preset: false }
    ]);
    expect(patched).toContain("Notes");
    expect(group70ForTag(patched, "ATTDEF", "NOTES")).toBe("1");
    expect(group70ForTag(patched, "ATTRIB", "NOTES")).toBe("1");
  });

  it("bundle still has one ATTRIB set per INSERT and a matching SEQEND each", () => {
    const dxf = runDxf(loadRaw("bundles/crestron-uc-cx100-t-wm.odio"));
    const inserts = countEntities(dxf, "INSERT");
    const attribs = countEntities(dxf, "ATTRIB");
    const attdefs = countEntities(dxf, "ATTDEF");
    const expected = deviceAttributes(buildDevicePrograms(loadRaw("bundles/crestron-uc-cx100-t-wm.odio")).programs[0]);
    // Expanded block defs may exist without being inserted, so INSERTs <= device BLOCKs.
    expect(inserts).toBeGreaterThanOrEqual(deviceBlockCount(dxf) > 0 ? 1 : 0);
    expect(inserts).toBeLessThanOrEqual(deviceBlockCount(dxf));
    expect(attribs).toBe(inserts * expected.length);
    expect(attdefs).toBe(deviceBlockCount(dxf) * expected.length);
    expect(countEntities(dxf, "SEQEND")).toBe(inserts);
  });
});

describe("DXF adapter — layers, ByLayer colour, power pin, expanded block", () => {
  it("uses named ODIO layers and ByLayer (256) on entities", () => {
    const dxf = runDxf(loadDevice("extron-dtp2-t-211.odio"));
    for (const name of [LAYER_BODY, LAYER_PIN, LAYER_TEXT, LAYER_ATTR, LAYER_CONN_TYPE]) {
      expect(dxf).toContain(name);
    }
    const layerColors: Record<string, string> = {};
    const lines = dxf.split(/\r?\n/);
    let inLayer = false;
    let layerName = "";
    for (let i = 0; i + 1 < lines.length; i += 2) {
      const code = lines[i].trim();
      const value = lines[i + 1].trim();
      if (code === "0") {
        inLayer = value === "LAYER";
        layerName = "";
        continue;
      }
      if (inLayer && code === "2") layerName = value;
      if (inLayer && code === "62" && layerName) layerColors[layerName] = value;
    }
    expect(layerColors[LAYER_BODY]).toBe("3");
    expect(layerColors[LAYER_PIN]).toBe("3");
    expect(layerColors[LAYER_TEXT]).toBe("7");

    // Entity colour 256 = ByLayer, for a sample of LINE / ARC / ATTRIB / INSERT.
    function colorsFor(type: string): string[] {
      const out: string[] = [];
      let inEnt = false;
      for (let i = 0; i + 1 < lines.length; i += 2) {
        const code = lines[i].trim();
        const value = lines[i + 1].trim();
        if (code === "0") {
          inEnt = value === type;
          continue;
        }
        if (inEnt && code === "62") out.push(value);
      }
      return out;
    }
    for (const type of ["LINE", "ARC", "CIRCLE", "TEXT", "INSERT", "ATTDEF", "ATTRIB"]) {
      const colors = colorsFor(type);
      expect(colors.length).toBeGreaterThan(0);
      expect(colors.every((c) => c === "256")).toBe(true);
    }
    expect(COLOR_BYLAYER).toBe(256);
    expect(DXF_LAYERS.length).toBe(5);
  });

  it("draws a left-side power pin and HD15 typeline on the Extron sample", () => {
    const dxf = runDxf(loadDevice("extron-dtp2-t-211.odio"));
    expect(dxf).toContain("12VDC PWR");
    expect(dxf).toContain("DCB");
    expect(dxf).toContain("HD15");
    expect(dxf).not.toContain("Hd15");
  });

  it("does not emit an _EXPANDED sibling when GPIO is eight connectors with no pin map", () => {
    const dxf = runDxf(loadDevice("generic-dsp-8gpio.odio"));
    expect(dxf).toContain("GPIO 1");
    expect(dxf).toContain("GPIO 8");
    expect(dxf).not.toContain("_EXPANDED");
    // --pin-view expanded still INSERTs the (only) block rather than emitting an empty drawing.
    const forced = DxfAdapter.export(loadDevice("generic-dsp-8gpio.odio"), {
      insertPinView: "expanded"
    }).files[0].content ?? "";
    expect(countEntities(forced, "INSERT")).toBe(1);
    expect(forced).not.toContain("_EXPANDED");
  });

  it("defines a sibling _EXPANDED block when poles[] is present and can INSERT it", () => {
    const collapsed = runDxf(loadDevice("extron-dtp2-t-211.odio"));
    expect(collapsed).toContain("_EXPANDED");
    expect(collapsed).toContain("RS-232");
    const expanded = DxfAdapter.export(loadDevice("extron-dtp2-t-211.odio"), {
      insertPinView: "expanded"
    }).files[0].content ?? "";
    expect(expanded).toContain("RS-232 TX");
    expect(expanded).toContain("RS-232 GND");

    const both = DxfAdapter.export(loadDevice("extron-dtp2-t-211.odio"), {
      insertPinView: "both"
    }).files[0].content ?? "";
    expect(countEntities(both, "INSERT")).toBe(2);
    expect(countEntities(both, "SEQEND")).toBe(2);
  });

  it("expands a pinout-only port into the same _EXPANDED pins as poles[]", () => {
    const pinoutOnly = parse(
      JSON.stringify({
        $schema: "https://opendeviceio.org/schema/v0.1/device.schema.json",
        odioVersion: "0.1.0",
        id: "acme/com-pinout",
        device: { manufacturer: "Acme", model: "COM-1", category: "av/control/processor" },
        ports: [
          {
            id: "com",
            label: "COM",
            direction: "bidirectional",
            connector: "euroblock-3.5mm",
            pinout: "rs232-3",
            signals: [{ domain: "control", transport: "rs-232" }]
          }
        ]
      })
    );
    const expanded = DxfAdapter.export(pinoutOnly, { insertPinView: "expanded" }).files[0].content ?? "";
    expect(expanded).toContain("_EXPANDED");
    expect(expanded).toContain("COM TX");
    expect(expanded).toContain("COM RX");
    expect(expanded).toContain("COM GND");
  });
});
