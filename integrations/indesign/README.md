# OpenDeviceIO → Adobe InDesign plugin

A UXP panel that places a device's **standardized I/O table** onto the active InDesign
document — author the `.odio` once, drop the same table onto your spec sheet. It fetches
the table as SVG from the OpenDeviceIO API (`?format=svg`); because the table is a
deterministic projection of the file, the datasheet never drifts from the data.

Placing the graphic calls `page.place(file)` and, if that build rejects a UXP file
entry, falls back to `page.place(file.nativePath)`. The panel itself is not executed
in CI.

## Requirements

- Adobe InDesign 2023 (18.0) or newer (UXP plugins).
- Adobe UXP Developer Tool (UDT) for loading during development.

## Install (end users)

Download **`opendeviceio-indesign.ccx`** from the GitHub Release and double-click it.
Creative Cloud installs the plugin (it warns that the package is not from the
Marketplace; accept that to continue). The panel appears under *Window › Plugins ›
OpenDeviceIO*. See [`../RELEASING.md`](../RELEASING.md).

## Load (development)

1. Open **UXP Developer Tool**.
2. **Add Plugin** → select this folder's `manifest.json`.
3. **Load** → with InDesign open and a document active, the **OpenDeviceIO** panel
   appears under *Window › Plugins*.

For distribution, the release workflow zips `manifest.json`, `index.html` and
`index.js` at the archive root into `opendeviceio-indesign.ccx`.

## Use

1. Open the document you're laying out.
2. In the panel, enter a device id (e.g. `crestron/dm-nvx-360`) and click **Place I/O
   table**. The SVG is placed on the active page; position/scale it like any placed
   graphic.

Point at another deployment by changing **API base** (default `https://opendeviceio.org`;
`http://localhost:3000` is allowed for local dev — see `manifest.json` network domains).

## How it works

`GET {base}/api/v1/devices/{id}?format=svg` returns the standardized I/O-table SVG. The
id is passed through `encodeURIComponent`. The panel writes the SVG to a temp file
(UXP `localFileSystem`) and places it with `page.place`.
