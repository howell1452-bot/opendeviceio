#!/usr/bin/env node
// Stamp a plugin release version (x.y.z) into the manifests the installers ship.
// Stamping the version a file already has is a success: the plugins-v0.1.0
// tag failed because every manifest already said 0.1.0 and an unchanged file
// was treated as a miss.
// Usage: node scripts/stamp-plugin-version.mjs 0.1.0
import { readFileSync, writeFileSync } from "node:fs";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
  console.error("usage: stamp-plugin-version.mjs <x.y.z>");
  process.exit(2);
}

// Each pattern captures the text before the version and the closing quote.
// Exactly one match is required, so a renamed attribute fails instead of
// silently leaving the old version in place. Only the captured value is
// replaced, which keeps surrounding whitespace and leaves an already-correct
// file byte-for-byte unchanged.
const targets = [
  {
    path: "integrations/autocad/PackageContents.xml",
    source: String.raw`(AppVersion\s*=\s*")[^"]*(")`,
  },
  {
    // Package/@Version only. SchemaVersion and the XML declaration stay put.
    path: "integrations/autocad/installer/OdioImport.wxs",
    source: String.raw`(<Package\b[^>]*\bVersion=")[^"]*(")`,
  },
  {
    path: "integrations/visio/installer/OdioToVisio.wxs",
    source: String.raw`(<Package\b[^>]*\bVersion=")[^"]*(")`,
  },
  {
    // (?<![A-Za-z_]) so "manifestVersion" is left alone.
    path: "integrations/indesign/manifest.json",
    source: String.raw`((?<![A-Za-z_])"version"\s*:\s*")[^"]*(")`,
  },
  {
    // "manifest_version" is left alone by the same lookbehind.
    path: "packages/mcp/mcpb/manifest.json",
    source: String.raw`((?<![A-Za-z_])"version"\s*:\s*")[^"]*(")`,
  },
];

function stamp(path, source) {
  const before = readFileSync(path, "utf8");
  const found = [...before.matchAll(new RegExp(source, "g"))];
  if (found.length !== 1) {
    console.error(`version stamp missed ${path}`);
    process.exit(1);
  }
  const after = before.replace(new RegExp(source), (_match, prefix, suffix) => {
    return `${prefix}${version}${suffix}`;
  });
  const checked = [...after.matchAll(new RegExp(source, "g"))];
  if (
    checked.length !== 1 ||
    checked[0][0] !== `${checked[0][1]}${version}${checked[0][2]}`
  ) {
    console.error(`version stamp missed ${path}`);
    process.exit(1);
  }
  if (after !== before) writeFileSync(path, after);
  console.log(`${after === before ? "unchanged" : "stamped"} ${path} -> ${version}`);
}

for (const target of targets) stamp(target.path, target.source);
