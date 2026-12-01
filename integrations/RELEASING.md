# Releasing the design-tool packages

Unsigned builds are what we ship. Signing stays wired up and runs only when the Azure
Trusted Signing secrets are present; with them absent, the workflow still produces
the artifacts and logs nothing signed. The workflow is
[`.github/workflows/release-plugins.yml`](../.github/workflows/release-plugins.yml).
One-time signing setup, if you add it later, is in
[`SIGNING-SETUP.md`](./SIGNING-SETUP.md).

## What a release contains

Asset names are **versionless**, so

`https://github.com/howell1452-bot/opendeviceio/releases/latest/download/<name>`

keeps working. The names live in one place, [`apps/web/lib/downloads.ts`](../apps/web/lib/downloads.ts),
and a test checks that every name also appears in the workflow:

| File | What it is |
| --- | --- |
| `OdioImport-autocad.zip` | AutoCAD 2019–2027 autoload bundle |
| `OdioImport-autocad.msi` | Per-user MSI for that bundle |
| `OdioToVisio.zip` | `OdioToVisio\` folder (exe, config, Newtonsoft.Json.dll, LICENSE.txt) |
| `OdioToVisio.msi` | Per-user MSI plus a Start-menu shortcut |
| `opendeviceio-indesign.ccx` | InDesign UXP package (`manifest.json` at the zip root) |
| `opendeviceio-mcp.mcpb` | MCP bundle for Claude Desktop extensions |
| `odio-export-windows-x64.zip` | Compiled `odio-export` CLI |
| `odio-export-macos-arm64.zip` | CLI, Apple silicon (Bun ad-hoc signed) |
| `odio-export-macos-x64.zip` | CLI, Intel Mac |
| `odio-export-linux-x64.zip` | CLI |
| `opendeviceio-adapters.tgz` | `npm pack` of `@opendeviceio/adapters` (not an `npm publish`) |
| `SHA256SUMS.txt` | `sha256sum` of the eleven packages |

That is 12 assets. Plugin releases must stay the **only non-prerelease** releases in
this repo. Any other non-prerelease release becomes `latest` and the download URLs
move. Use a prerelease flag for anything else, or stop using `latest` in the URLs.

`/tools` links each user-facing file at `releases/latest/download/<name>`. **Do not
merge that website change until `plugins-v0.1.0` exists and lists these 12 assets.**
Until then the buttons 404.

## What CI does and does not do

On every pull request, `.github/workflows/ci.yml` (`integrations` job) builds the
AutoCAD and Visio projects on `ubuntu-latest`, checks the bundle payload, runs the
DrawProgram fixture tests, lints the WiX / PackageContents / InDesign manifest, and
validates the MCPB manifest.

The release workflow (tag `plugins-v*`, or a manual run that only uploads artifacts):

- **windows** — .NET 8 and 10, all three AutoCAD TFMs, Visio, the `.bundle`, both
  MSIs (WiX **5.0.2** and `WixToolset.UI.wixext/5.0.2`, `-bindpath`), optional
  Authenticode when `AZURE_CLIENT_ID` is set.
- **indesign** — `opendeviceio-indesign.ccx`.
- **mcpb** — `scripts/build-mcpb.sh`.
- **cli** — `bun build --compile` for the four `odio-export` targets. `zip` keeps
  the executable bit. macOS builds are ad-hoc signed by Bun; users clear quarantine
  with `xattr -d com.apple.quarantine ./odio-export` or right-click > Open.
- **npm** — packs the adapters tarball. It does **not** publish to npm.
- **release** — tag only. Attaches the 12 files with `make_latest: true`.

The tag version (`plugins-v0.1.0` → `0.1.0`) is stamped into `PackageContents.xml`
`AppVersion`, both `.wxs` `Package/@Version`, the InDesign manifest `version`, and
the MCPB manifest `version`.

## Cut the first release

1. Merge the integration and workflow changes. Hold the `/tools` download-button
   commit until step 3 is done.
2. From the commit that contains this workflow (and not the download buttons, if
   they are not merged yet):

   ```
   git tag plugins-v0.1.0
   git push origin plugins-v0.1.0
   ```

3. Confirm `gh release view plugins-v0.1.0` lists all 12 assets, and that each
   `releases/latest/download/<name>` URL returns 200.
4. Then merge the `/tools` download buttons.

npm publishing is separate and manual, in this order, because the MCP server
imports `validateChassis` which shipped in SDK 0.1.1:

1. `@opendeviceio/sdk@0.1.1`
2. `@opendeviceio/adapters@0.1.1`
3. `@opendeviceio/mcp@0.1.0`

Do not publish from CI.

## What only a Windows machine can prove

CI cannot launch AutoCAD, Visio or InDesign. After the release exists, smoke-test
on Windows:

- AutoCAD: install the bundle or MSI, restart, run `ODIOIMPORT`.
- Visio: open a drawing, start **OpenDeviceIO Visio Importer**, enter a device id.
- InDesign: double-click the `.ccx`, then Window > Plugins > OpenDeviceIO.
