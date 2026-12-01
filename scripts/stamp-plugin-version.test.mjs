// Runs the stamp script against the manifests in the tree.
// 1. The version already in those files must succeed and change nothing.
// 2. A different version must land in every target, exactly once.
// 3. Stamping that same version again must succeed and change nothing.
// 4. A file that no longer matches must still fail.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const script = "scripts/stamp-plugin-version.mjs";
const files = [
  "integrations/autocad/PackageContents.xml",
  "integrations/autocad/installer/OdioImport.wxs",
  "integrations/visio/installer/OdioToVisio.wxs",
  "integrations/indesign/manifest.json",
  "packages/mcp/mcpb/manifest.json",
];

const needles = {
  "integrations/autocad/PackageContents.xml": (version) => `AppVersion="${version}"`,
  "integrations/autocad/installer/OdioImport.wxs": (version) => `Version="${version}"`,
  "integrations/visio/installer/OdioToVisio.wxs": (version) => `Version="${version}"`,
  "integrations/indesign/manifest.json": (version) => `"version": "${version}"`,
  "packages/mcp/mcpb/manifest.json": (version) => `"version": "${version}"`,
};

function fail(message) {
  console.error(message);
  process.exit(1);
}

function count(text, needle) {
  return text.split(needle).length - 1;
}

function assertVersion(version) {
  for (const path of files) {
    const text = readFileSync(path, "utf8");
    const needle = needles[path](version);
    const hits = count(text, needle);
    if (hits !== 1) fail(`${path} has ${hits} occurrences of ${needle}, expected 1`);
  }
}

function assertLogged(output) {
  for (const path of files) {
    if (!output.includes(` ${path} -> `)) fail(`stamp output did not mention ${path}:\n${output}`);
  }
}

function stamp(version) {
  try {
    return execFileSync(process.execPath, [script, version], { encoding: "utf8" });
  } catch (error) {
    const stderr = error.stderr?.toString() ?? "";
    const stdout = error.stdout?.toString() ?? "";
    fail(`stamp ${version} exited ${error.status}\n${stdout}${stderr}`);
  }
}

function bytes() {
  return new Map(files.map((path) => [path, readFileSync(path)]));
}

function same(left, right, label) {
  for (const path of files) {
    if (!left.get(path).equals(right.get(path))) fail(`${path} ${label}`);
  }
}

const originals = bytes();
const current = readFileSync(files[0], "utf8").match(/AppVersion="(\d+\.\d+\.\d+)"/);
if (!current) fail("could not read the current AppVersion");
const currentVersion = current[1];
const otherVersion = currentVersion === "9.9.9" ? "9.9.8" : "9.9.9";

try {
  const first = stamp(currentVersion);
  same(originals, bytes(), `changed while stamping the current version ${currentVersion}`);
  assertVersion(currentVersion);
  assertLogged(first);

  const updated = stamp(otherVersion);
  assertVersion(otherVersion);
  assertLogged(updated);
  for (const path of files) {
    const text = readFileSync(path, "utf8");
    if (count(text, needles[path](currentVersion)) !== 0) {
      fail(`${path} still has ${needles[path](currentVersion)}`);
    }
  }
  const indesign = readFileSync("integrations/indesign/manifest.json", "utf8");
  if (!indesign.includes('"manifestVersion": 5')) fail("InDesign manifestVersion changed");
  if (!indesign.includes('"minVersion": "18.0"')) fail("InDesign minVersion changed");
  const mcpb = readFileSync("packages/mcp/mcpb/manifest.json", "utf8");
  if (!mcpb.includes('"manifest_version": "0.3"')) fail("MCPB manifest_version changed");
  const packageXml = readFileSync(files[0], "utf8");
  if (!packageXml.includes('SchemaVersion="1.0"')) fail("SchemaVersion changed");

  const stamped = bytes();
  const again = stamp(otherVersion);
  same(stamped, bytes(), `changed when ${otherVersion} was stamped a second time`);
  assertVersion(otherVersion);
  assertLogged(again);

  const broken = readFileSync(files[0], "utf8").replace('AppVersion="', 'AppVersionX="');
  writeFileSync(files[0], broken);
  let missed = false;
  try {
    execFileSync(process.execPath, [script, otherVersion], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    missed = error.status === 1 && String(error.stderr).includes(`version stamp missed ${files[0]}`);
  }
  if (!missed) fail("stamp succeeded after AppVersion was renamed");
} finally {
  for (const [path, body] of originals) writeFileSync(path, body);
}

console.log("stamp-plugin-version.test.mjs ok");
