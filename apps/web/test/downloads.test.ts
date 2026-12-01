import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { DOWNLOADS, RELEASE_ASSET_FILES, RELEASE_BASE } from "../lib/downloads";
import { REPO_URL } from "../lib/project";

const workflow = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../../../.github/workflows/release-plugins.yml"),
  "utf8"
);

describe("plugin release asset names", () => {
  it("points latest downloads at this repo", () => {
    expect(RELEASE_BASE).toBe(`${REPO_URL}/releases/latest/download`);
  });

  it("lists every release asset, including the checksum", () => {
    expect(RELEASE_ASSET_FILES).toHaveLength(12);
    expect(RELEASE_ASSET_FILES).toContain("SHA256SUMS.txt");
    expect(new Set(RELEASE_ASSET_FILES).size).toBe(RELEASE_ASSET_FILES.length);
  });

  it("every name in downloads.ts appears in release-plugins.yml", () => {
    for (const file of RELEASE_ASSET_FILES) {
      expect(workflow, file).toContain(file);
    }
    for (const download of DOWNLOADS) {
      expect(workflow, download.file).toContain(download.file);
      expect(RELEASE_ASSET_FILES).toContain(download.file);
    }
  });
});
