import type { Metadata } from "next";
import Link from "next/link";
import { DOWNLOADS, downloadHref, type DownloadAsset } from "@/lib/downloads";
import { REPO_URL } from "@/lib/project";

export const metadata: Metadata = {
  alternates: { canonical: "/tools" },
  title: "Tools & integrations",
  description:
    "Ways to use OpenDeviceIO: the in-browser viewer and authoring form, the AutoCAD import add-in (2019–2027), Visio and InDesign, the command-line exporter, the TypeScript SDK, and the free public API."
};

const REPO = REPO_URL;

interface Tool {
  name: string;
  tag: string;
  description: string;
  href: string;
  cta: string;
  external?: boolean;
  note?: string;
}

interface InstallCard {
  id: string;
  name: string;
  tag: string;
  description: string;
  sourceHref: string;
  sourceLabel: string;
  steps: string[];
  unsignedNote: string;
  downloads: DownloadAsset[];
}

const WEB_TOOLS: Tool[] = [
  {
    name: "ODIO viewer",
    tag: "In browser",
    description:
      "Drop an .odio file and instantly see its standardized I/O table. Export SVG or a self-contained HTML page. Nothing is uploaded.",
    href: "/viewer",
    cta: "Open the viewer"
  },
  {
    name: "Author an .odio",
    tag: "In browser",
    description:
      "Build a valid .odio device file from a form — identity, ports, signals, power — with a live I/O-table preview. The fastest way to publish a device.",
    href: "/author",
    cta: "Start authoring"
  }
];

function downloadsFor(tool: DownloadAsset["tool"]): DownloadAsset[] {
  return DOWNLOADS.filter((item) => item.tool === tool);
}

const INTEGRATIONS: InstallCard[] = [
  {
    id: "autocad",
    name: "AutoCAD add-in (2019–2027, Windows)",
    tag: "Windows",
    description:
      "Adds the ODIOIMPORT command. Enter a device id and it draws the schematic block into the active drawing, fetched live from the API. One bundle covers AutoCAD 2019–2024 (.NET Framework 4.8), 2025–2026 (.NET 8) and 2027 (.NET 10).",
    sourceHref: `${REPO}/tree/main/integrations/autocad`,
    sourceLabel: "Source on GitHub",
    steps: [
      "Right-click the zip > Properties > Unblock.",
      "Extract so OdioImport.bundle is in %APPDATA%\\Autodesk\\ApplicationPlugins (the MSI does this for you).",
      "Restart AutoCAD and type ODIOIMPORT."
    ],
    unsignedNote:
      "If AutoCAD shows “Unsigned Executable File”, choose Always Load, or add the folder under OPTIONS > Files > Trusted Locations. The MSI shows SmartScreen: More info > Run anyway.",
    downloads: downloadsFor("autocad")
  },
  {
    id: "visio",
    name: "Visio importer (Windows)",
    tag: "Windows",
    description:
      "Draws blocks onto the active Visio page from a device id. It runs alongside Visio and is not a ribbon button.",
    sourceHref: `${REPO}/tree/main/integrations/visio`,
    sourceLabel: "Source on GitHub",
    steps: [
      "Install the MSI, or extract the zip.",
      "Open a Visio drawing.",
      "Start “OpenDeviceIO Visio Importer” and enter a device id."
    ],
    unsignedNote:
      "SmartScreen: More info > Run anyway. It runs alongside Visio and is not a ribbon button.",
    downloads: downloadsFor("visio")
  },
  {
    id: "indesign",
    name: "InDesign panel (2023+)",
    tag: "2023+",
    description:
      "A UXP panel that places the standardized I/O table onto your spec-sheet layout straight from a device id — author once, render onto your datasheet.",
    sourceHref: `${REPO}/tree/main/integrations/indesign`,
    sourceLabel: "Source on GitHub",
    steps: [
      "Double-click the .ccx; Creative Cloud installs it (accept the “not from the Marketplace” warning).",
      "Window > Plugins > OpenDeviceIO."
    ],
    unsignedNote: "Creative Cloud warns the package is not from the Marketplace. Accept the warning to install.",
    downloads: downloadsFor("indesign")
  },
  {
    id: "mcp",
    name: "MCP server for AI agents",
    tag: "For AI agents",
    description:
      "Search the registry, fetch .odio device documents and I/O tables, and validate a proposed design (including chassis slot fit). The .mcpb installs in Claude Desktop. Other MCP clients can run the server from source.",
    sourceHref: `${REPO}/tree/main/packages/mcp`,
    sourceLabel: "Source on GitHub for other MCP clients",
    steps: ["Claude Desktop > Settings > Extensions, drag the file in, Install."],
    unsignedNote: "The extension package is an unsigned build. Claude Desktop asks you to confirm before it installs.",
    downloads: downloadsFor("mcp")
  }
];

const CLI_CARD: InstallCard = {
  id: "cli",
  name: "Command-line exporter",
  tag: "odio-export",
  description:
    "Converts an .odio file to EasySchematic, DXF, or an I/O-table SVG/HTML. EasySchematic export goes through this tool, the @opendeviceio/adapters package, or the API.",
  sourceHref: `${REPO}/tree/main/packages/adapters`,
  sourceLabel: "Source on GitHub",
  steps: [
    "Unzip the archive for your OS.",
    "Run odio-export on an .odio file with -t easyschematic, -t dxf, or -t table-svg."
  ],
  unsignedNote:
    "macOS: run `xattr -d com.apple.quarantine ./odio-export` once, or right-click > Open. Windows: SmartScreen > More info > Run anyway.",
  downloads: downloadsFor("cli")
};

const DEV_TOOLS: Tool[] = [
  {
    name: "@opendeviceio/sdk",
    tag: "npm",
    description:
      "TypeScript SDK: generated types, an Ajv validator, bundle/chassis flattening, and the I/O-table model. The schema is the source of truth.",
    href: "https://www.npmjs.com/package/@opendeviceio/sdk",
    cta: "View on npm",
    external: true
  },
  {
    name: "@opendeviceio/adapters",
    tag: "npm",
    description:
      "Renderers: the standardized I/O table (SVG/HTML), AutoCAD DXF blocks, EasySchematic device templates, and the host-agnostic DrawProgram the native add-ins consume. Publish order on npm is the SDK, then this package.",
    href: "https://www.npmjs.com/package/@opendeviceio/adapters",
    cta: "View on npm",
    external: true
  },
  {
    name: "Public REST API",
    tag: "Free",
    description:
      "Pull any registry device by id — the raw .odio, or render-ready projections via ?format=draw (DrawProgram), table, or svg. CORS-enabled, no key.",
    href: "/implement#api",
    cta: "API guide"
  }
];

function ToolCard({ tool }: { tool: Tool }) {
  const inner = (
    <>
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold text-slate-900">{tool.name}</h3>
        <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
          {tool.tag}
        </span>
      </div>
      <p className="mt-2 flex-1 text-sm text-slate-600">{tool.description}</p>
      {tool.note ? <p className="mt-2 text-xs text-slate-400">{tool.note}</p> : null}
      <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand-700 group-hover:text-brand-900">
        {tool.cta} →
      </span>
    </>
  );
  const cls =
    "group flex h-full flex-col rounded-xl border border-slate-200 bg-white p-5 transition hover:border-brand-300 hover:shadow-md";
  return tool.external ? (
    <a href={tool.href} target="_blank" rel="noreferrer" className={cls}>
      {inner}
    </a>
  ) : (
    <Link href={tool.href} className={cls}>
      {inner}
    </Link>
  );
}

function InstallCardView({ card }: { card: InstallCard }) {
  return (
    <article
      data-integration={card.id}
      className="flex h-full flex-col rounded-xl border border-slate-200 bg-white p-5"
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold text-slate-900">{card.name}</h3>
        <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
          {card.tag}
        </span>
      </div>
      <p className="mt-2 text-sm text-slate-600">{card.description}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {card.downloads.map((item) => (
          <a
            key={item.file}
            href={downloadHref(item.file)}
            download
            className="download-button inline-flex items-center rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm transition hover:bg-brand-700"
          >
            {item.label}
            {item.sizeHint ? <span className="ml-1 font-normal text-brand-100">{item.sizeHint}</span> : null}
          </a>
        ))}
      </div>
      <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-slate-700">
        {card.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p className="mt-3 text-xs text-slate-500">
        <span className="font-medium text-slate-700">Unsigned build.</span> {card.unsignedNote}
      </p>
      <a href={card.sourceHref} className="mt-3 text-sm text-slate-500 underline hover:text-slate-800">
        {card.sourceLabel}
      </a>
    </article>
  );
}

function Section({ title, blurb, tools }: { title: string; blurb: string; tools: Tool[] }) {
  return (
    <section className="mt-10">
      <h2 className="text-xl font-bold text-slate-900">{title}</h2>
      <p className="mt-1 text-sm text-slate-500">{blurb}</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tools.map((t) => (
          <ToolCard key={t.name} tool={t} />
        ))}
      </div>
    </section>
  );
}

export default function ToolsPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <p className="text-sm font-medium uppercase tracking-wide text-brand-700">Tools</p>
      <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">Tools &amp; integrations</h1>
      <p className="mt-3 max-w-2xl text-slate-600">
        Everything for working with{" "}
        <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-sm">.odio</code> files —
        from the browser, your CAD/Visio/layout tools, or code.
      </p>

      <Section
        title="In the browser"
        blurb="No install — view or author .odio files right here."
        tools={WEB_TOOLS}
      />
      <section className="mt-10">
        <h2 className="text-xl font-bold text-slate-900">Design-tool integrations</h2>
        <p className="mt-1 text-sm text-slate-500">
          Free, unsigned builds from our GitHub Releases. Your OS may warn the first time; each card says how to
          allow it.
        </p>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {INTEGRATIONS.map((card) => (
            <InstallCardView key={card.id} card={card} />
          ))}
        </div>
      </section>
      <Section
        title="For developers"
        blurb="Build ODIO into your own tools. EasySchematic, DXF and I/O-table export go through odio-export, @opendeviceio/adapters, or the API."
        tools={DEV_TOOLS}
      />
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <InstallCardView card={CLI_CARD} />
      </div>
    </div>
  );
}
