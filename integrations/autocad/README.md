# OpenDeviceIO — AutoCAD import add-in

Adds the **`ODIOIMPORT`** command to AutoCAD: enter a device id, and the add-in
pulls that device's schematic block from the OpenDeviceIO API and draws it into the
active drawing as a real block (outline, labeled terminals, title). Block layout is
computed server-side from the `.odio` file (the single source shared with DXF and
Visio), so the add-in only translates draw instructions → AutoCAD entities.

CI builds this project on every pull request (net48, net8.0-windows and
net10.0-windows). The downloadable bundle and MSI are unsigned until signing
secrets are configured. See [`../RELEASING.md`](../RELEASING.md).

## Requirements

- AutoCAD 2019–2024 (Win64, .NET Framework 4.8), 2025–2026 (.NET 8) or 2027 (.NET 10).
- .NET SDK 8 and 10 (`EnableWindowsTargeting` lets the Windows TFMs build on Linux).

## Build

```
dotnet build OdioImport.csproj -c Release
```

The AutoCAD managed assemblies come from the **`AutoCAD.NET`** NuGet packages
(reference-only, `ExcludeAssets=runtime`), so it builds without AutoCAD installed
and `acdbmgd` / `accoremgd` / `acmgd` are not copied into `bin/`. Newtonsoft.Json
is copied, because the bundle has to ship it.

| AutoCAD | TFM | `AutoCAD.NET` | Bundle folder |
| --- | --- | --- | --- |
| 2019–2024 | net48 | 23.0.0 | `Contents/net48` |
| 2025–2026 | net8.0-windows | 25.0.1 | `Contents/net8` |
| 2027 | net10.0-windows | 26.0.0 | `Contents/net10` |

## Install

Download **`OdioImport-autocad.zip`** or **`OdioImport-autocad.msi`** from the
GitHub Release (versionless names; see [`../RELEASING.md`](../RELEASING.md)).

The zip is an auto-load bundle. Unblock it, then extract so this layout sits under
`%APPDATA%\Autodesk\ApplicationPlugins\` (the MSI does that for you):

```
OdioImport.bundle\
  PackageContents.xml
  Contents\
    net48\   OdioImport.dll, Newtonsoft.Json.dll
    net8\    OdioImport.dll, Newtonsoft.Json.dll, OdioImport.deps.json
    net10\   OdioImport.dll, Newtonsoft.Json.dll, OdioImport.deps.json
```

Restart AutoCAD and type `ODIOIMPORT`. These builds are unsigned. If AutoCAD shows
"Unsigned Executable File", choose Always Load, or add the folder under
OPTIONS > Files > Trusted Locations. The MSI shows SmartScreen: More info > Run anyway.

## Use

```
Command: ODIOIMPORT
OpenDeviceIO device id (e.g. crestron/dm-md8x8): crestron/dm-nvx-360
Insertion point: <pick>
```

The block is drawn at 1 unit = 1 mm. Bundles/kits draw one block per device in a row,
with cables listed beneath; modular-chassis cards are titled by their slot.

Point the add-in at a different deployment with the `ODIO_API_BASE` environment
variable (default `https://opendeviceio.org`).

## How it works

`GET {ODIO_API_BASE}/api/v1/devices/{id}?format=draw` returns a `DocumentPrograms`
document (`programs[]` of `{ width, height, title, ops[] }`, plus `cables[]`). The
id is escaped per path segment so the slash between brand and model stays. Each op
is `rect | line | circle | text | connection` in millimetres (origin bottom-left, Y up).
`OdioCommands.ToEntity` maps each to a Polyline/Line/Circle/MText; `text` ops use MText
attachment points for justification (native font metrics, so no fitting needed).
