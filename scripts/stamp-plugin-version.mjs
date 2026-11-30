#!/usr/bin/env node
// Stamp a plugin release version (x.y.z) into the manifests the installers ship.
// Usage: node scripts/stamp-plugin-version.mjs 0.1.0
import { readFileSync, writeFileSync } from "node:fs";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
  console.error("usage: stamp-plugin-version.mjs <x.y.z>");
  process.exit(2);
}

function replace(path, re, to) {
  const before = readFileSync(path, "utf8");
  const after = before.replace(re, to);
  if (after === before) {
    console.error(`version stamp missed ${path}`);
    process.exit(1);
  }
  writeFileSync(path, after);
  console.log(`stamped ${path} -> ${version}`);
}

// (?<![A-Za-z_]) so "manifest_version" / "manifestVersion" are left alone.
const jsonVersion = /(?<![A-Za-z_])"version":\s*"[^"]*"/;

replace(
  "integrations/autocad/PackageContents.xml",
  /AppVersion="[^"]*"/,
  `AppVersion="${version}"`
);
// Version sits on its own line inside <Package>, and it is the only Version
// attribute in each file.
replace(
  "integrations/autocad/installer/OdioImport.wxs",
  /Version="[^"]*"/,
  `Version="${version}"`
);
replace(
  "integrations/visio/installer/OdioToVisio.wxs",
  /Version="[^"]*"/,
  `Version="${version}"`
);
replace("integrations/indesign/manifest.json", jsonVersion, `"version": "${version}"`);
replace("packages/mcp/mcpb/manifest.json", jsonVersion, `"version": "${version}"`);
