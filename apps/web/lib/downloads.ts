// Versionless GitHub Release assets. The names are the contract with
// .github/workflows/release-plugins.yml: /tools links
// `${RELEASE_BASE}/${file}`, which only resolves once a non-prerelease
// plugins-v* release exists. Keep plugin releases the only non-prerelease
// releases in this repo, or "latest" will point somewhere else.

import { REPO_URL } from "./project";

export const RELEASE_BASE = `${REPO_URL}/releases/latest/download`;

/** Every file attached to a plugin release, including the checksum. */
export const RELEASE_ASSET_FILES = [
  "OdioImport-autocad.zip",
  "OdioImport-autocad.msi",
  "OdioToVisio.zip",
  "OdioToVisio.msi",
  "opendeviceio-indesign.ccx",
  "opendeviceio-mcp.mcpb",
  "odio-export-windows-x64.zip",
  "odio-export-macos-arm64.zip",
  "odio-export-macos-x64.zip",
  "odio-export-linux-x64.zip",
  "opendeviceio-adapters.tgz",
  "SHA256SUMS.txt"
] as const;

export type ReleaseAssetFile = (typeof RELEASE_ASSET_FILES)[number];

export interface DownloadAsset {
  tool: "autocad" | "visio" | "indesign" | "mcp" | "cli";
  file: ReleaseAssetFile;
  label: string;
  os?: string;
  sizeHint?: string;
}

/** Buttons on /tools. Checksums and the npm tarball stay on the Release only. */
export const DOWNLOADS: readonly DownloadAsset[] = [
  {
    tool: "autocad",
    file: "OdioImport-autocad.zip",
    label: "Download .zip (bundle)",
    os: "Windows"
  },
  {
    tool: "autocad",
    file: "OdioImport-autocad.msi",
    label: "Download .msi",
    os: "Windows"
  },
  {
    tool: "visio",
    file: "OdioToVisio.msi",
    label: "Download .msi",
    os: "Windows"
  },
  {
    tool: "visio",
    file: "OdioToVisio.zip",
    label: "Download .zip",
    os: "Windows"
  },
  {
    tool: "indesign",
    file: "opendeviceio-indesign.ccx",
    label: "Download .ccx"
  },
  {
    tool: "mcp",
    file: "opendeviceio-mcp.mcpb",
    label: "Download .mcpb",
    sizeHint: "~170 KB"
  },
  {
    tool: "cli",
    file: "odio-export-windows-x64.zip",
    label: "Windows",
    os: "Windows",
    sizeHint: "~40–55 MB"
  },
  {
    tool: "cli",
    file: "odio-export-macos-arm64.zip",
    label: "macOS Apple silicon",
    os: "macOS",
    sizeHint: "~40–55 MB"
  },
  {
    tool: "cli",
    file: "odio-export-macos-x64.zip",
    label: "macOS Intel",
    os: "macOS",
    sizeHint: "~40–55 MB"
  },
  {
    tool: "cli",
    file: "odio-export-linux-x64.zip",
    label: "Linux",
    os: "Linux",
    sizeHint: "~40–55 MB"
  }
];

export function downloadHref(file: string): string {
  return `${RELEASE_BASE}/${file}`;
}
