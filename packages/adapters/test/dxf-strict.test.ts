// Strict structural checks modelled on what AutoCAD's DXF reader rejects
// ("Invalid or incomplete DXF input -- drawing discarded" / "press ENTER to
// continue"). ezdxf, LibreDWG and the ODA converter are all more lenient than
// AutoCAD, so these rules are checked directly on the emitted group codes.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parse, type OdioDevice } from "@opendeviceio/sdk";
import { DxfAdapter } from "../src/index.js";
import { canonicalizeDxfEntities } from "../src/dxf.js";
import { strictDxfProblems, records, subclasses } from "./strict-dxf.js";

const here = dirname(fileURLToPath(import.meta.url));
const examplesDir = resolve(here, "../../../examples");

function load(path: string): OdioDevice {
  const raw = readFileSync(path, "utf8");
  try {
    return parse(raw);
  } catch {
    return JSON.parse(raw) as OdioDevice;
  }
}

const cases: [string, string][] = [
  ["qsc-core-8-flex (live regression)", join(here, "fixtures/qsc-core-8-flex.odio")],
  ["lightware-ucx-4x2-hc60d", join(examplesDir, "lightware-ucx-4x2-hc60d.odio")],
  ["extron-dtp2-t-211", join(examplesDir, "extron-dtp2-t-211.odio")],
  ["generic-dsp-8gpio", join(examplesDir, "generic-dsp-8gpio.odio")],
  ["netgear-m4250-poe", join(examplesDir, "netgear-m4250-poe.odio")],
  ["av-processor-crosscutting", join(examplesDir, "av-processor-crosscutting.odio")],
  ["crestron bundle", join(examplesDir, "bundles/crestron-uc-cx100-t-wm.odio")],
  ["modular frame bundle", join(examplesDir, "bundles/example-modular-frame-configured.odio")]
];

describe("DXF adapter — AutoCAD strict reader rules", () => {
  for (const [label, path] of cases) {
    for (const view of ["collapsed", "expanded", "both"] as const) {
      it(`${label} (${view}) passes the strict structural checks`, () => {
        const dxf = DxfAdapter.export(load(path), { insertPinView: view }).files[0].content ?? "";
        expect(strictDxfProblems(dxf)).toEqual([]);
      });
    }
  }

  it("ATTDEF/ATTRIB never carry group 73 or 280 inside AcDbText (AutoCAD discards the drawing)", () => {
    const dxf = DxfAdapter.export(load(cases[0][1])).files[0].content ?? "";
    for (const r of records(dxf).filter((x) => x.type === "ATTDEF" || x.type === "ATTRIB")) {
      const text = subclasses(r).find((s) => s.name === "AcDbText");
      expect(text?.codes).not.toContain(73);
      expect(text?.codes).not.toContain(280);
    }
  });

  it("the validator flags the pre-fix writer layout", () => {
    const bad = [
      "0", "INSERT", "5", "10", "330", "1", "100", "AcDbEntity", "8", "0", "100", "AcDbBlockReference",
      "2", "B", "10", "0", "20", "0", "30", "0", "66", "1",
      "0", "ATTRIB", "5", "11", "330", "1", "100", "AcDbEntity", "8", "0", "100", "AcDbText",
      "10", "0", "20", "0", "30", "0", "40", "2", "1", "v", "7", "STANDARD", "72", "0",
      "11", "0", "21", "0", "31", "0", "73", "0", "100", "AcDbAttribute", "280", "0", "2", "T", "70", "0",
      "0", "SEQEND", "5", "12", "330", "10", "100", "AcDbEntity", "8", "0", "0", "EOF"
    ].join("\n");
    const problems = strictDxfProblems(bad);
    expect(problems.some((p) => p.includes("group 73 not allowed in AcDbText"))).toBe(true);
    expect(problems.some((p) => p.includes("66 should lead"))).toBe(true);
    const fixed = canonicalizeDxfEntities(bad);
    const after = strictDxfProblems(fixed).filter((p) => p.includes("AcDbText") || p.includes("66 should lead"));
    expect(after).toEqual([]);
  });
});
