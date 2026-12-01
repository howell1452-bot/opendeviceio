// The draw-instruction contract between packages/adapters/src/drawops.ts and the
// AutoCAD/Visio add-in DTOs (integrations/autocad/src/DrawProgram.cs). One test
// generates fixtures with buildDevicePrograms from examples/ and compares field
// names to the C# JsonProperty list. integrations/tests/DrawProgram.Tests
// deserializes the checked-in lightware fixture this produces.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { parseDocument } from "@opendeviceio/sdk";
import { buildDevicePrograms } from "../src/drawops.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const examplesDir = resolve(repoRoot, "examples");
const drawProgramCs = resolve(repoRoot, "integrations/autocad/src/DrawProgram.cs");
const drawopsTs = resolve(repoRoot, "packages/adapters/src/drawops.ts");
const exampleFixture = resolve(
  repoRoot,
  "integrations/tests/fixtures/lightware-ucx-4x2-hc60d.draw.json"
);

const validExamples = readdirSync(examplesDir).filter((f) => /\.odio(\.json)?$/i.test(f));

/** JsonProperty names declared on each sealed class in DrawProgram.cs. */
function csharpProperties(source: string): Record<string, Set<string>> {
  const classes: Record<string, Set<string>> = {};
  for (const part of source.split(/public sealed class /).slice(1)) {
    const name = part.match(/^[A-Za-z0-9_]+/)![0];
    const body = part.slice(0, part.indexOf("\n    }"));
    const names = new Set<string>();
    for (const match of body.matchAll(/\[JsonProperty\("([^"]+)"\)\]/g)) names.add(match[1]);
    classes[name] = names;
  }
  return classes;
}

function fieldNames(block: string): Set<string> {
  const set = new Set<string>();
  for (const match of block.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\??:/g)) set.add(match[1]);
  return set;
}

function sliceBetween(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw new Error(`could not slice ${start} .. ${end}`);
  return source.slice(from, to);
}

describe("DrawProgram field-name contract", () => {
  const props = csharpProperties(readFileSync(drawProgramCs, "utf8"));
  const ts = readFileSync(drawopsTs, "utf8");
  const tsFields = {
    document: fieldNames(sliceBetween(ts, "export interface DocumentPrograms", "export function buildDeviceProgramPair")),
    program: fieldNames(sliceBetween(ts, "export interface DrawProgram {", "export function textWidth")),
    op: fieldNames(sliceBetween(ts, "export type DrawOp =", "export interface DrawProgramIdentity"))
  };

  it("TypeScript DrawProgram field names match DrawProgram.cs JsonProperty names", () => {
    expect(props.DocumentPrograms).toEqual(
      new Set(["programs", "expandedPrograms", "hasExpandablePins", "cables", "warnings", "fileBase"])
    );
    expect(tsFields.document).toEqual(props.DocumentPrograms);
    expect(tsFields.program).toEqual(props.DrawProgram);
    expect(tsFields.op).toEqual(props.DrawOp);
  });

  it("generates fixtures with buildDevicePrograms from examples/ and compares field names", () => {
    expect(validExamples.length).toBeGreaterThan(0);
    const docKeys = new Set<string>();
    const programKeys = new Set<string>();
    const opKeys = new Set<string>();
    let lightware = "";

    for (const name of validExamples) {
      const document = parseDocument(readFileSync(join(examplesDir, name), "utf8"));
      const generated = buildDevicePrograms(document as never);
      for (const key of Object.keys(generated)) docKeys.add(key);
      for (const program of generated.programs) {
        for (const key of Object.keys(program)) programKeys.add(key);
        for (const op of program.ops) {
          for (const key of Object.keys(op)) opKeys.add(key);
        }
      }
      if (name === "lightware-ucx-4x2-hc60d.odio") {
        lightware = JSON.stringify(generated, null, 2) + "\n";
      }
    }

    for (const key of docKeys) expect(props.DocumentPrograms.has(key), key).toBe(true);
    for (const key of programKeys) expect(props.DrawProgram.has(key), key).toBe(true);
    for (const key of opKeys) expect(props.DrawOp.has(key), key).toBe(true);

    for (const key of ["programs", "cables", "warnings", "fileBase"]) {
      expect(docKeys.has(key), key).toBe(true);
    }
    for (const key of ["units", "width", "height", "title", "ops"]) {
      expect(programKeys.has(key), key).toBe(true);
    }

    // Same bytes the C# test deserializes. Regenerate with this test's
    // JSON.stringify if drawops output changes.
    expect(lightware).toBe(readFileSync(exampleFixture, "utf8"));
  });
});
