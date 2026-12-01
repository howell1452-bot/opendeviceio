# OpenDeviceIO → Microsoft Visio importer

Draws an ODIO device's schematic block onto the active Visio page by fetching its
**DrawProgram** from the OpenDeviceIO API (`?format=draw`) and drawing live shapes via
the Visio COM API — **no `.vssx` stencil files** (which proved unreliable to render).
Same draw-instruction contract as the AutoCAD add-in; layout is computed server-side.

The tool runs **alongside** Visio. It is not a ribbon button. CI builds the net48
project on every pull request. Downloads are unsigned until signing secrets are set.

## Install (end users)

Download **`OdioToVisio.msi`** or **`OdioToVisio.zip`** from the GitHub Release
(versionless names; see [`../RELEASING.md`](../RELEASING.md)).

The MSI installs the tool per-user and adds a Start-menu shortcut (**OpenDeviceIO
Visio Importer**). The zip is an `OdioToVisio\` folder with `OdioToVisio.exe`,
`OdioToVisio.exe.config`, `Newtonsoft.Json.dll` and `LICENSE.txt`. With a Visio
drawing open, start the importer, enter a device id, and the block is drawn on the
active page.

Windows SmartScreen: More info > Run anyway. These builds are unsigned.

## Build

```
dotnet build OdioToVisio.csproj -c Release
```

The Visio interop types come from the **`Visio2013.PrimaryInteropAssembly`** NuGet
(author Microsoft, version 1.0.0.4) and are embedded, so
`Microsoft.Office.Interop.Visio.dll` is not copied next to the exe. The output is
`OdioToVisio.exe`, `OdioToVisio.exe.config` and `Newtonsoft.Json.dll`. Visio is
required only at run time. (CI also packages an MSI; see `installer/OdioToVisio.wxs`.
WiX is pinned to 5.0.2.)

## Use (from a build)

Open Visio (with a drawing/page active), then run:

```
OdioToVisio crestron/dm-nvx-360       # or run with no arg and it prompts for the id
```

It attaches to the running Visio (or launches one), fetches the device, and draws the
block on the active page (1 mm → 1/25.4 in). Bundles draw one block per device in a row
with cables listed beneath; modular-chassis cards are titled by slot.

Point at another deployment with `ODIO_API_BASE` (default `https://opendeviceio.org`).

## How it works

`GET {ODIO_API_BASE}/api/v1/devices/{id}?format=draw` → `DocumentPrograms`
(`programs[]` of `{ width, height, title, ops[] }`). The id is escaped per path
segment so the slash between brand and model stays. Each op (`rect | line | circle |
text | connection`, mm / origin bottom-left / Y up) maps to a Visio
`DrawRectangle`/`DrawLine`/`DrawOval`/text shape.
