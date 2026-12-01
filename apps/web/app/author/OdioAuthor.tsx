"use client";

import { useMemo, useState } from "react";
import { SubmitToRegistry, type SubmitOrg } from "@/components/SubmitToRegistry";
import { deviceSchema, getPinout, listPinouts, normalizeManufacturer, validate } from "@opendeviceio/sdk";
import { buildIoTable, renderTableSvg, renderTableHtml } from "@opendeviceio/adapters";
import {
  buildDoc,
  polesOverridePinout,
  slugId,
  type ConsumptionForm,
  type PoleForm,
  type PortForm,
  type PowerInputForm,
  type SignalForm
} from "./build-doc";

// Form-based authoring for a new .odio file (JSON syntax): identity, ports
// (count, channels, pole count, pinout, pin labels), and power. Live SDK
// validation and the I/O-table preview. Editing an existing registry document
// stays in OdioEditor so fields this form does not model are not dropped.

const DOMAINS = ["video", "audio", "control", "network", "data", "power"] as const;
const DIRECTIONS = ["input", "output", "bidirectional"] as const;
const POWER_TYPES = ["ac", "dc", "poe", "usb-pd"] as const;
const FACES = ["", "front", "rear", "top", "bottom", "left", "right"] as const;
const PINOUTS = listPinouts();

const CONNECTORS: string[] = (() => {
  try {
    const defs = (deviceSchema as unknown as { $defs?: { connector?: { enum?: string[] } } }).$defs;
    return defs?.connector?.enum ?? ["other"];
  } catch {
    return ["other"];
  }
})();

let nextKey = 1;
const k = () => nextKey++;

function blankSignal(domain = "video"): SignalForm {
  return { domain, transport: "", channels: "", direction: "", balanced: false };
}

function newPort(): PortForm {
  return {
    key: k(),
    label: "",
    direction: "input",
    connector: "hdmi-type-a",
    connectorOther: "",
    count: 1,
    poleCount: "",
    pinout: "",
    poles: [],
    notes: "",
    locationFace: "",
    locationGroup: "",
    signals: [blankSignal()]
  };
}

function polesFromPinout(id: string): PoleForm[] {
  const entry = getPinout(id);
  if (!entry) return [];
  return entry.poles.map((pole) => ({
    pole: String(pole.pole),
    function: pole.function,
    label: pole.label
  }));
}

function download(name: string, text: string, type: string) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const inputCls =
  "w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500";
const labelCls = "block text-xs font-medium text-slate-500";

const emptyConsumption: ConsumptionForm = { typical: "", max: "", standby: "", redundant: false };

export function OdioAuthor({
  signedIn = false,
  brands = [],
  orgs = []
}: {
  signedIn?: boolean;
  brands?: string[];
  /** Verified design-vendor orgs the user can submit as. */
  orgs?: SubmitOrg[];
}) {
  const [device, setDevice] = useState({
    manufacturer: "",
    model: "",
    category: "",
    productLine: "",
    sku: ""
  });
  const [ports, setPorts] = useState<PortForm[]>([newPort()]);
  const [power, setPower] = useState<PowerInputForm[]>([]);
  const [consumption, setConsumption] = useState<ConsumptionForm>(emptyConsumption);
  const [publishState, setPublishState] = useState<{ status: "idle" | "busy" | "ok" | "error"; message?: string }>({ status: "idle" });

  const { doc, errors, warnings, svg, json } = useMemo(() => {
    const d = buildDoc(device, ports, power, consumption);
    const json = JSON.stringify(d, null, 2);
    let errors: string[] = [];
    let warnings: string[] = [];
    try {
      const res = validate(d as never);
      errors = res.valid ? [] : res.errors.map((e) => `${e.path || "(root)"}: ${e.message}`);
      warnings = res.warnings.map((w) => `${w.path || "(root)"}: ${w.message}`);
    } catch (e) {
      errors = [e instanceof Error ? e.message : String(e)];
    }
    let svg: string | null = null;
    if (errors.length === 0) {
      try {
        svg = renderTableSvg(buildIoTable(d as never)).replace(/^<\?xml[^>]*\?>\s*/, "");
      } catch {
        svg = null;
      }
    }
    return { doc: d, errors, warnings, svg, json };
  }, [device, ports, power, consumption]);

  const setPort = (i: number, patch: Partial<PortForm>) =>
    setPorts((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const setSignal = (pi: number, si: number, patch: Partial<SignalForm>) =>
    setPorts((ps) =>
      ps.map((p, j) =>
        j === pi ? { ...p, signals: p.signals.map((s, x) => (x === si ? { ...s, ...patch } : s)) } : p
      )
    );
  const setPole = (pi: number, ri: number, patch: Partial<PoleForm>) =>
    setPorts((ps) =>
      ps.map((p, j) =>
        j === pi ? { ...p, poles: p.poles.map((row, x) => (x === ri ? { ...row, ...patch } : row)) } : p
      )
    );

  const choosePinout = (i: number, pinout: string) => {
    if (!pinout) {
      setPort(i, { pinout: "" });
      return;
    }
    const entry = getPinout(pinout);
    setPort(i, {
      pinout,
      poleCount: entry ? String(entry.poles.length) : "",
      poles: polesFromPinout(pinout)
    });
  };

  const fileBase = slugId(`${device.manufacturer || "device"}-${device.model || ""}`);

  // Publishing is gated to signed-in manufacturers and scoped to their approved
  // brands. The button is convenience over POST /api/v1/devices, which re-checks
  // auth + brand server-side (RLS), so this can't be bypassed from the client.
  const trimmedMfr = device.manufacturer.trim();
  // Memberships use the canonical brand name; compare canonically.
  const brandOk =
    trimmedMfr.length > 0 &&
    brands
      .map((b) => normalizeManufacturer(b) ?? b)
      .includes(normalizeManufacturer(trimmedMfr) ?? trimmedMfr);
  const canPublish = signedIn && errors.length === 0 && brandOk && publishState.status !== "busy";

  const publish = async () => {
    setPublishState({ status: "busy" });
    try {
      const res = await fetch("/api/v1/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: json
      });
      if (res.ok) {
        setPublishState({ status: "ok", message: String((doc as { id?: string }).id ?? "") });
      } else {
        const e = (await res.json().catch(() => ({}))) as { error?: string };
        setPublishState({ status: "error", message: e.error ?? `HTTP ${res.status}` });
      }
    } catch (e) {
      setPublishState({ status: "error", message: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="grid gap-8 lg:grid-cols-2">
      {/* ---- Form ---- */}
      <div className="space-y-8">
        <section>
          <h2 className="text-lg font-semibold text-slate-900">Identity</h2>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="author-manufacturer">Manufacturer *</label>
              <input
                id="author-manufacturer"
                className={inputCls}
                value={device.manufacturer}
                onChange={(e) => setDevice({ ...device, manufacturer: e.target.value })}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="author-model">Model *</label>
              <input
                id="author-model"
                className={inputCls}
                value={device.model}
                onChange={(e) => setDevice({ ...device, model: e.target.value })}
              />
            </div>
            <div>
              <label className={labelCls}>Category</label>
              <input
                className={inputCls}
                placeholder="av/switcher/matrix"
                value={device.category}
                onChange={(e) => setDevice({ ...device, category: e.target.value })}
              />
            </div>
            <div>
              <label className={labelCls}>Product line</label>
              <input
                className={inputCls}
                value={device.productLine}
                onChange={(e) => setDevice({ ...device, productLine: e.target.value })}
              />
            </div>
            <div>
              <label className={labelCls}>SKU</label>
              <input
                className={inputCls}
                value={device.sku}
                onChange={(e) => setDevice({ ...device, sku: e.target.value })}
              />
            </div>
          </div>
        </section>

        <section>
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">Ports</h2>
            <button
              type="button"
              onClick={() => setPorts((ps) => [...ps, newPort()])}
              className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
            >
              + Add port
            </button>
          </div>
          <div className="mt-3 space-y-4">
            {ports.map((p, i) => {
              const overrides = polesOverridePinout(p);
              return (
                <div key={p.key} className="rounded-lg border border-slate-200 bg-white p-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2">
                      <label className={labelCls} htmlFor={`port-${p.key}-label`}>Label</label>
                      <input
                        id={`port-${p.key}-label`}
                        className={inputCls}
                        placeholder="HDMI IN 1"
                        value={p.label}
                        onChange={(e) => setPort(i, { label: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className={labelCls} htmlFor={`port-${p.key}-direction`}>Direction</label>
                      <select
                        id={`port-${p.key}-direction`}
                        className={inputCls}
                        value={p.direction}
                        onChange={(e) => setPort(i, { direction: e.target.value })}
                      >
                        {DIRECTIONS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelCls} htmlFor={`port-${p.key}-count`}>Identical connectors</label>
                      <input
                        id={`port-${p.key}-count`}
                        type="number"
                        min={1}
                        className={inputCls}
                        value={p.count}
                        onChange={(e) => setPort(i, { count: Math.max(1, Number(e.target.value) || 1) })}
                      />
                      <p className="mt-1 text-[11px] text-slate-400">How many identical jacks. Not pin count, not channels.</p>
                    </div>
                    <div>
                      <label className={labelCls} htmlFor={`port-${p.key}-poleCount`}>Pole count</label>
                      <input
                        id={`port-${p.key}-poleCount`}
                        type="number"
                        min={1}
                        className={inputCls}
                        placeholder="pins on one jack"
                        value={p.poleCount}
                        onChange={(e) => setPort(i, { poleCount: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className={labelCls} htmlFor={`port-${p.key}-pinout`}>Pinout</label>
                      <select
                        id={`port-${p.key}-pinout`}
                        className={inputCls}
                        value={p.pinout}
                        onChange={(e) => choosePinout(i, e.target.value)}
                      >
                        <option value="">none</option>
                        {PINOUTS.map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.id}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label className={labelCls} htmlFor={`port-${p.key}-connector`}>Connector</label>
                      <select
                        id={`port-${p.key}-connector`}
                        className={inputCls}
                        value={p.connector}
                        onChange={(e) => setPort(i, { connector: e.target.value })}
                      >
                        {CONNECTORS.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    {p.connector === "other" ? (
                      <div className="col-span-2">
                        <label className={labelCls}>Connector name (other)</label>
                        <input
                          className={inputCls}
                          value={p.connectorOther}
                          onChange={(e) => setPort(i, { connectorOther: e.target.value })}
                        />
                      </div>
                    ) : null}
                    <div>
                      <label className={labelCls} htmlFor={`port-${p.key}-face`}>Face</label>
                      <select
                        id={`port-${p.key}-face`}
                        className={inputCls}
                        value={p.locationFace}
                        onChange={(e) => setPort(i, { locationFace: e.target.value })}
                      >
                        {FACES.map((face) => (
                          <option key={face || "unset"} value={face}>
                            {face || "unspecified"}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelCls} htmlFor={`port-${p.key}-group`}>Location group</label>
                      <input
                        id={`port-${p.key}-group`}
                        className={inputCls}
                        placeholder="inputs"
                        value={p.locationGroup}
                        onChange={(e) => setPort(i, { locationGroup: e.target.value })}
                      />
                    </div>
                    <div className="col-span-2">
                      <label className={labelCls} htmlFor={`port-${p.key}-notes`}>Notes</label>
                      <input
                        id={`port-${p.key}-notes`}
                        className={inputCls}
                        value={p.notes}
                        onChange={(e) => setPort(i, { notes: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="mt-3">
                    <div className="flex items-center justify-between">
                      <span className={labelCls}>Pins</span>
                      <button
                        type="button"
                        onClick={() =>
                          setPort(i, {
                            poles: [
                              ...p.poles,
                              { pole: String(p.poles.length + 1), function: "", label: "" }
                            ]
                          })
                        }
                        className="text-xs font-medium text-brand-700 hover:text-brand-900"
                      >
                        + pin
                      </button>
                    </div>
                    {p.pinout && overrides ? (
                      <p className="mt-1 text-xs text-amber-700">
                        These pins override <code className="font-mono">{p.pinout}</code>. The template is not applied.
                      </p>
                    ) : null}
                    {p.pinout && !overrides && p.poles.length > 0 ? (
                      <p className="mt-1 text-xs text-slate-500">
                        Matches <code className="font-mono">{p.pinout}</code>. Edit a pin to override the template.
                        Clearing the pinout keeps these rows.
                      </p>
                    ) : null}
                    <div className="mt-1 space-y-2">
                      {p.poles.map((row, ri) => (
                        <div key={ri} className="grid grid-cols-[4rem_1fr_1fr_auto] gap-2">
                          <input
                            aria-label={`Pole ${ri + 1} number`}
                            className={inputCls}
                            value={row.pole}
                            onChange={(e) => setPole(i, ri, { pole: e.target.value })}
                          />
                          <input
                            aria-label={`Pole ${ri + 1} function`}
                            className={inputCls}
                            placeholder="function"
                            value={row.function}
                            onChange={(e) => setPole(i, ri, { function: e.target.value })}
                          />
                          <input
                            aria-label={`Pole ${ri + 1} label`}
                            className={inputCls}
                            placeholder="label"
                            value={row.label}
                            onChange={(e) => setPole(i, ri, { label: e.target.value })}
                          />
                          <button
                            type="button"
                            aria-label={`Remove pin ${ri + 1}`}
                            onClick={() => setPort(i, { poles: p.poles.filter((_, x) => x !== ri) })}
                            className="px-2 text-slate-400 hover:text-red-600"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="mt-3">
                    <div className="flex items-center justify-between">
                      <span className={labelCls}>Signals</span>
                      <button
                        type="button"
                        onClick={() => setPort(i, { signals: [...p.signals, blankSignal("control")] })}
                        className="text-xs font-medium text-brand-700 hover:text-brand-900"
                      >
                        + signal
                      </button>
                    </div>
                    <div className="mt-1 space-y-2">
                      {p.signals.map((s, si) => (
                        <div key={si} className="rounded-md border border-slate-100 p-2">
                          <div className="flex gap-2">
                            <select
                              aria-label={`Signal ${si + 1} domain`}
                              className={inputCls}
                              value={s.domain}
                              onChange={(e) => setSignal(i, si, { domain: e.target.value })}
                            >
                              {DOMAINS.map((d) => (
                                <option key={d} value={d}>
                                  {d}
                                </option>
                              ))}
                            </select>
                            <input
                              aria-label={`Signal ${si + 1} transport`}
                              className={inputCls}
                              placeholder="transport (e.g. hdmi, dante)"
                              value={s.transport}
                              onChange={(e) => setSignal(i, si, { transport: e.target.value })}
                            />
                            {p.signals.length > 1 ? (
                              <button
                                type="button"
                                onClick={() => setPort(i, { signals: p.signals.filter((_, x) => x !== si) })}
                                className="shrink-0 px-2 text-slate-400 hover:text-red-600"
                                aria-label="remove signal"
                              >
                                ×
                              </button>
                            ) : null}
                          </div>
                          <div className="mt-2 grid grid-cols-2 gap-2">
                            <div>
                              <label className={labelCls} htmlFor={`sig-${p.key}-${si}-channels`}>Channels</label>
                              <input
                                id={`sig-${p.key}-${si}-channels`}
                                type="number"
                                min={1}
                                className={inputCls}
                                placeholder="1"
                                value={s.channels}
                                onChange={(e) => setSignal(i, si, { channels: e.target.value })}
                              />
                            </div>
                            <div>
                              <label className={labelCls} htmlFor={`sig-${p.key}-${si}-direction`}>Signal direction</label>
                              <select
                                id={`sig-${p.key}-${si}-direction`}
                                className={inputCls}
                                value={s.direction}
                                onChange={(e) => setSignal(i, si, { direction: e.target.value })}
                              >
                                <option value="">inherit port</option>
                                {DIRECTIONS.map((d) => (
                                  <option key={d} value={d}>
                                    {d}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                          {s.domain === "audio" ? (
                            <label className="mt-2 flex items-center gap-2 text-xs text-slate-600">
                              <input
                                type="checkbox"
                                checked={s.balanced}
                                onChange={(e) => setSignal(i, si, { balanced: e.target.checked })}
                              />
                              Balanced
                            </label>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="mt-3 text-right">
                    <button
                      type="button"
                      onClick={() => setPorts((ps) => ps.filter((_, j) => j !== i))}
                      className="text-xs font-medium text-slate-400 hover:text-red-600"
                    >
                      Remove port
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section>
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">Power</h2>
            <button
              type="button"
              onClick={() =>
                setPower((p) => [
                  ...p,
                  {
                    key: k(),
                    type: "ac",
                    voltageRange: "",
                    nominalVoltage: "",
                    standard: "",
                    connector: "",
                    frequencyHz: ""
                  }
                ])
              }
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:border-brand-400"
            >
              + Add power input
            </button>
          </div>
          <div className="mt-3 space-y-3">
            {power.map((pw, i) => (
              <div key={pw.key} className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
                <div className="grid grid-cols-4 gap-2">
                  <select
                    aria-label="Power type"
                    className={inputCls}
                    value={pw.type}
                    onChange={(e) => setPower((p) => p.map((x, j) => (j === i ? { ...x, type: e.target.value } : x)))}
                  >
                    {POWER_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label="Voltage range"
                    className={inputCls}
                    placeholder="100-240V"
                    value={pw.voltageRange}
                    onChange={(e) => setPower((p) => p.map((x, j) => (j === i ? { ...x, voltageRange: e.target.value } : x)))}
                  />
                  <input
                    aria-label="Nominal voltage"
                    className={inputCls}
                    placeholder="V (DC)"
                    value={pw.nominalVoltage}
                    onChange={(e) => setPower((p) => p.map((x, j) => (j === i ? { ...x, nominalVoltage: e.target.value } : x)))}
                  />
                  <div className="flex gap-1">
                    <input
                      aria-label="Power standard"
                      className={inputCls}
                      placeholder="std (802.3at)"
                      value={pw.standard}
                      onChange={(e) => setPower((p) => p.map((x, j) => (j === i ? { ...x, standard: e.target.value } : x)))}
                    />
                    <button
                      type="button"
                      onClick={() => setPower((p) => p.filter((_, j) => j !== i))}
                      className="shrink-0 px-1 text-slate-400 hover:text-red-600"
                      aria-label="remove power input"
                    >
                      ×
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    aria-label="Power connector"
                    className={inputCls}
                    value={pw.connector}
                    onChange={(e) => setPower((p) => p.map((x, j) => (j === i ? { ...x, connector: e.target.value } : x)))}
                  >
                    <option value="">connector</option>
                    {CONNECTORS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label="Frequency"
                    className={inputCls}
                    placeholder="frequency (50/60)"
                    value={pw.frequencyHz}
                    onChange={(e) => setPower((p) => p.map((x, j) => (j === i ? { ...x, frequencyHz: e.target.value } : x)))}
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <div>
              <label className={labelCls} htmlFor="power-typical">Typical watts</label>
              <input
                id="power-typical"
                className={inputCls}
                inputMode="decimal"
                value={consumption.typical}
                onChange={(e) => setConsumption({ ...consumption, typical: e.target.value })}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="power-max">Max watts</label>
              <input
                id="power-max"
                className={inputCls}
                inputMode="decimal"
                value={consumption.max}
                onChange={(e) => setConsumption({ ...consumption, max: e.target.value })}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="power-standby">Standby watts</label>
              <input
                id="power-standby"
                className={inputCls}
                inputMode="decimal"
                value={consumption.standby}
                onChange={(e) => setConsumption({ ...consumption, standby: e.target.value })}
              />
            </div>
          </div>
          <label className="mt-2 flex items-center gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              checked={consumption.redundant}
              onChange={(e) => setConsumption({ ...consumption, redundant: e.target.checked })}
            />
            Redundant supplies
          </label>
        </section>
      </div>

      {/* ---- Live preview ---- */}
      <div className="lg:sticky lg:top-6 lg:self-start">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900">Preview</h2>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={errors.length > 0}
              onClick={() => download(`${fileBase}.odio`, json, "application/vnd.odio+json")}
              className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white enabled:hover:bg-brand-700 disabled:opacity-40"
            >
              Download .odio
            </button>
            <button
              type="button"
              disabled={errors.length > 0}
              onClick={() => download(`${fileBase}.io-table.html`, renderTableHtml(doc as never), "text/html")}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 enabled:hover:border-brand-400 disabled:opacity-40"
            >
              HTML
            </button>
          </div>
        </div>

        {errors.length > 0 ? (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            <strong className="font-semibold">{errors.length} issue(s) to resolve:</strong>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
              {errors.slice(0, 8).map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            ✓ Valid ODIO document.
          </div>
        )}

        {warnings.length > 0 ? (
          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
            <ul className="list-disc space-y-0.5 pl-4">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Publish (gated to signed-in manufacturers, scoped to approved brands). */}
        <div className="mt-3">
          {signedIn && brands.length > 0 ? (
            <>
              <button
                type="button"
                onClick={publish}
                disabled={!canPublish}
                className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white enabled:hover:bg-emerald-700 disabled:opacity-40"
              >
                {publishState.status === "busy" ? "Publishing…" : "Publish as manufacturer-verified"}
              </button>
              {errors.length === 0 && !brandOk ? (
                <p className="mt-2 text-xs text-amber-700">
                  Your account isn&apos;t approved to publish for{" "}
                  <strong>{trimmedMfr || "(no manufacturer)"}</strong>. Approved:{" "}
                  {brands.length ? brands.join(", ") : "none"}.{" "}
                  <a className="underline" href="/brands/claim">
                    Claim your brand
                  </a>
                  .
                </p>
              ) : null}
              {publishState.status === "ok" ? (
                <p className="mt-2 text-xs text-emerald-700">
                  Published as <code className="font-mono">{publishState.message}</code> —{" "}
                  <a className="underline" href={`/registry/${publishState.message}`}>
                    view in registry
                  </a>{" "}
                  (manufacturer-verified).
                </p>
              ) : null}
              {publishState.status === "error" ? (
                <p className="mt-2 text-xs text-red-700">Publish failed: {publishState.message}</p>
              ) : null}
            </>
          ) : null}
          {signedIn && !brandOk ? (
            <div className={`rounded-lg border border-slate-200 bg-white p-3 ${brands.length > 0 ? "mt-4" : ""}`}>
              <p className="mb-2 text-xs text-slate-600">
                Submit it to the registry as an unverified record. Manufacturer?{" "}
                <a className="underline" href="/brands/claim">
                  Claim your brand
                </a>
                .
              </p>
              <SubmitToRegistry document={errors.length === 0 ? doc : null} orgs={orgs} />
            </div>
          ) : null}
          {!signedIn ? (
            <p className="text-xs text-slate-500">
              <a className="underline" href="/signin?next=/author">
                Sign in
              </a>{" "}
              to submit this to the registry (any account works), or just download it above.
            </p>
          ) : null}
        </div>

        {svg ? (
          <div
            className="mt-4 overflow-x-auto rounded-xl border border-slate-200 bg-white p-3 shadow-sm [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : null}

        <details className="mt-4">
          <summary className="cursor-pointer text-sm text-slate-500">View .odio source</summary>
          <pre data-testid="odio-source" className="mt-2 max-h-96 overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">
            {json}
          </pre>
        </details>
      </div>
    </div>
  );
}
