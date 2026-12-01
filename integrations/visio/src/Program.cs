using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Runtime.InteropServices;
using Newtonsoft.Json;
using VisioApi = Microsoft.Office.Interop.Visio;

namespace OpenDeviceIO.Visio
{
    // OdioToVisio: attach to a running Visio (or launch one), fetch a device's
    // DrawProgram from the OpenDeviceIO API, and draw the schematic block onto the
    // active page via the Visio COM API. Draws live shapes — no .vssx stencil.
    //
    // Usage:  OdioToVisio <device-id>            e.g. OdioToVisio crestron/dm-nvx-360
    // Env:    ODIO_API_BASE (default https://opendeviceio.org)
    //
    // DEVELOPER PREVIEW — not compiled/tested here. Visio COM cell names/units are the
    // most likely things to adjust. mm -> inches via /25.4; Visio Y is already up.
    //
    // Colours follow the named ODIO layers (body/pins green, text default) rather than
    // being baked onto each shape, so they stay consistent with the AutoCAD block.
    // When a device has expandable pins (a poles[] map or a resolved pinout), both
    // views are grouped into one shape with Shape Data "Pin view" (Collapsed /
    // Expanded) showing or hiding the geometry. A bare channel count is not a pin map.
    internal static class Program
    {
        private static readonly HttpClient Http = new HttpClient();
        private const double MmToIn = 1.0 / 25.4;

        // Readable mid-green counterpart of AutoCAD ACI 3 on a white Visio page.
        private const string BodyPinRgb = "0,176,80";
        private const string TextRgb = "0,0,0";

        private static int Main(string[] args)
        {
            // Accept the id as an argument, or prompt (so a Start-menu shortcut works).
            string id = args.Length >= 1 ? args[0] : null;
            if (string.IsNullOrWhiteSpace(id))
            {
                Console.Write("OpenDeviceIO device id (e.g. crestron/dm-nvx-360): ");
                id = (Console.ReadLine() ?? "").Trim();
            }
            if (string.IsNullOrWhiteSpace(id))
            {
                Console.Error.WriteLine("No device id given.");
                return 2;
            }
            string apiBase = Environment.GetEnvironmentVariable("ODIO_API_BASE") ?? "https://opendeviceio.org";

            DocumentPrograms doc;
            try
            {
                string url = $"{apiBase}/api/v1/devices/{EscapeId(id)}?format=draw";
                Console.WriteLine($"Fetching {url} ...");
                string json = Http.GetStringAsync(url).GetAwaiter().GetResult();
                doc = JsonConvert.DeserializeObject<DocumentPrograms>(json);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"Fetch/parse failed: {ex.Message}");
                return 1;
            }
            if (doc?.Programs == null || doc.Programs.Count == 0)
            {
                Console.Error.WriteLine("No blocks returned for that id.");
                return 1;
            }

            VisioApi.Application app = GetOrStartVisio();
            if (app == null) { Console.Error.WriteLine("Could not start/attach to Visio."); return 1; }
            VisioApi.Page page = app.ActivePage ?? app.Documents.Add("").Pages[1];

            const double blockGapMm = 40.0;
            double cursorMm = 0.0;
            int drawn = 0;
            for (int i = 0; i < doc.Programs.Count; i++)
            {
                DrawProgram program = doc.Programs[i];
                DrawProgram expanded =
                    doc.HasExpandablePins && doc.ExpandedPrograms != null && i < doc.ExpandedPrograms.Count
                        ? doc.ExpandedPrograms[i]
                        : null;
                DrawProgramOnPage(page, program, expanded, cursorMm);
                cursorMm += program.Width + blockGapMm;
                drawn++;
            }

            double cyMm = -16.0;
            foreach (CableAnnotation c in doc.Cables ?? new List<CableAnnotation>())
            {
                DrawText(page, c.Label ?? "", 0, cyMm, 2.0, "left", "baseline", maxWidthMm: 80, layer: "ODIO-TEXT");
                cyMm -= 7.2;
            }

            Console.WriteLine($"Imported {drawn} block(s) for '{id}'.");
            return 0;
        }

        private static VisioApi.Application GetOrStartVisio()
        {
            try { return (VisioApi.Application)Marshal.GetActiveObject("Visio.Application"); }
            catch { /* none running */ }
            try { return new VisioApi.Application { Visible = true }; }
            catch { return null; }
        }

        private static void DrawProgramOnPage(VisioApi.Page page, DrawProgram program, DrawProgram expanded, double offsetXmm)
        {
            var collapsedParts = DrawOpsAndFields(page, program, offsetXmm);
            VisioApi.Shape collapsedGroup = TryGroup(page, collapsedParts.Shapes) ?? (collapsedParts.Shapes.Count > 0 ? collapsedParts.Shapes[0] : null);

            VisioApi.Shape expandedGroup = null;
            DrawnParts expandedParts = null;
            if (expanded != null)
            {
                expandedParts = DrawOpsAndFields(page, expanded, offsetXmm);
                expandedGroup = TryGroup(page, expandedParts.Shapes) ?? (expandedParts.Shapes.Count > 0 ? expandedParts.Shapes[0] : null);
            }

            VisioApi.Shape host;
            if (collapsedGroup != null && expandedGroup != null && !ReferenceEquals(collapsedGroup, expandedGroup))
            {
                host = TryGroup(page, new List<VisioApi.Shape> { collapsedGroup, expandedGroup }) ?? collapsedGroup;
            }
            else
            {
                host = collapsedGroup;
            }

            if (host == null) return;

            foreach (DrawField field in program.Fields ?? new List<DrawField>())
            {
                if (string.IsNullOrEmpty(field.Tag)) continue;
                AddShapeData(host, field);
            }

            if (expandedGroup != null)
            {
                AddPinViewData(host);
                try
                {
                    collapsedGroup.CellsU["Hide"].FormulaU = "IF(" + host.NameID + "!Prop.PIN_VIEW=\"Expanded\",1,0)";
                    expandedGroup.CellsU["Hide"].FormulaU = "IF(" + host.NameID + "!Prop.PIN_VIEW=\"Expanded\",0,1)";
                }
                catch { /* Hide cell / formula syntax can differ across Visio versions */ }
            }

            BindFieldText(host, collapsedParts.FieldShapes);
            if (expandedParts != null) BindFieldText(host, expandedParts.FieldShapes);
        }

        private sealed class DrawnParts
        {
            public List<VisioApi.Shape> Shapes = new List<VisioApi.Shape>();
            public Dictionary<string, VisioApi.Shape> FieldShapes = new Dictionary<string, VisioApi.Shape>(StringComparer.OrdinalIgnoreCase);
        }

        private static DrawnParts DrawOpsAndFields(VisioApi.Page page, DrawProgram program, double offsetXmm)
        {
            var parts = new DrawnParts();
            foreach (DrawOp op in program.Ops)
            {
                switch (op.Op)
                {
                    case "rect":
                    {
                        var s = page.DrawRectangle(
                            In(offsetXmm + op.X), In(op.Y), In(offsetXmm + op.X + op.W), In(op.Y + op.H));
                        if (!string.IsNullOrEmpty(op.Fill)) SetFill(s, op.Fill);
                        else NoFill(s);
                        if (op.CornerRadius > 0)
                        {
                            try { s.CellsU["Rounding"].FormulaU = $"{In(op.CornerRadius)} in"; } catch { }
                        }
                        ApplyLayerStyle(s, op.Layer ?? "ODIO-BODY", isText: false);
                        parts.Shapes.Add(s);
                        break;
                    }
                    case "line":
                    {
                        var s = page.DrawLine(In(offsetXmm + op.X1), In(op.Y1), In(offsetXmm + op.X2), In(op.Y2));
                        ApplyLayerStyle(s, op.Layer ?? "ODIO-PIN", isText: false);
                        parts.Shapes.Add(s);
                        break;
                    }
                    case "circle":
                    {
                        var s = page.DrawOval(
                            In(offsetXmm + op.X - op.R), In(op.Y - op.R),
                            In(offsetXmm + op.X + op.R), In(op.Y + op.R));
                        ApplyLayerStyle(s, op.Layer ?? "ODIO-PIN", isText: false);
                        parts.Shapes.Add(s);
                        break;
                    }
                    case "text":
                        // Tagged text is backed by a DrawField (Shape Data); skip the static copy.
                        if (!string.IsNullOrEmpty(op.Tag)) break;
                        parts.Shapes.Add(DrawText(page, op.Value ?? "", offsetXmm + op.X, op.Y, op.H, op.Align, op.Valign, op.MaxWidth ?? 0, op.Layer ?? "ODIO-TEXT"));
                        break;
                    case "connection":
                        // Visio connection points could be added to the body shape's
                        // Connection-Points section; omitted in this preview.
                        break;
                }
            }

            foreach (DrawField field in program.Fields ?? new List<DrawField>())
            {
                if (!field.Visible) continue;
                var s = DrawText(page, field.Value ?? "", offsetXmm + field.X, field.Y, field.H, field.Align, field.Valign, field.MaxWidth ?? 0, field.Layer ?? "ODIO-ATTR");
                parts.Shapes.Add(s);
                if (!string.IsNullOrEmpty(field.Tag)) parts.FieldShapes[field.Tag] = s;
            }
            return parts;
        }

        private static VisioApi.Shape TryGroup(VisioApi.Page page, List<VisioApi.Shape> shapes)
        {
            if (shapes == null || shapes.Count < 2) return null;
            try
            {
                var sel = page.Application.ActiveWindow.Selection;
                sel.DeselectAll();
                foreach (var s in shapes) sel.Select(s, 2); // 2 = visSelect
                sel.Group();
                return sel.Count > 0 ? sel[1] : null;
            }
            catch
            {
                return null;
            }
        }

        // Prop.<TAG> on the grouped block — Visio's equivalent of the AutoCAD Properties palette.
        private static void AddShapeData(VisioApi.Shape host, DrawField field)
        {
            try
            {
                const short visSectionProp = 243;
                host.AddNamedRow(visSectionProp, field.Tag, 0);
                host.CellsU["Prop." + field.Tag].FormulaU = VisioString(field.Value ?? "");
                try { host.CellsU["Prop." + field.Tag + ".Label"].FormulaU = VisioString(field.Prompt ?? field.Tag); } catch { }
                try { host.CellsU["Prop." + field.Tag + ".Prompt"].FormulaU = VisioString(field.Prompt ?? field.Tag); } catch { }
                try { host.CellsU["Prop." + field.Tag + ".Invisible"].FormulaU = field.Visible ? "0" : "1"; } catch { }
            }
            catch { /* Shape Data section may already have the row, or the cell names differ. */ }
        }

        private static void AddPinViewData(VisioApi.Shape host)
        {
            try
            {
                const short visSectionProp = 243;
                host.AddNamedRow(visSectionProp, "PIN_VIEW", 0);
                host.CellsU["Prop.PIN_VIEW"].FormulaU = VisioString("Collapsed");
                try { host.CellsU["Prop.PIN_VIEW.Label"].FormulaU = VisioString("Pin view"); } catch { }
                try { host.CellsU["Prop.PIN_VIEW.Prompt"].FormulaU = VisioString("Collapsed (one line per connector) or Expanded (one line per pin)"); } catch { }
                try { host.CellsU["Prop.PIN_VIEW.Type"].FormulaU = "1"; } catch { } // 1 = fixed list
                try { host.CellsU["Prop.PIN_VIEW.Format"].FormulaU = VisioString("Collapsed;Expanded"); } catch { }
            }
            catch { /* Shape Data section / list type may differ across Visio versions. */ }
        }

        private static void BindFieldText(VisioApi.Shape host, Dictionary<string, VisioApi.Shape> fieldShapes)
        {
            if (host == null || fieldShapes == null) return;
            foreach (var kv in fieldShapes)
            {
                try
                {
                    var chars = kv.Value.Characters;
                    chars.Begin = 0;
                    chars.End = chars.CharCount;
                    chars.AddCustomFieldU(host.NameID + "!Prop." + kv.Key, 0);
                }
                catch { /* cell/formula names vary across Visio versions */ }
            }
        }

        private static string VisioString(string value)
        {
            return "\"" + (value ?? "").Replace("\"", "\"\"") + "\"";
        }

        // Place a text shape whose box is positioned so the text aligns to (xMm,yMm).
        private static VisioApi.Shape DrawText(VisioApi.Page page, string text, double xMm, double yMm,
            double hMm, string align, string valign, double maxWidthMm, string layer)
        {
            double wMm = maxWidthMm > 0 ? maxWidthMm : Math.Max(20, text.Length * hMm * 0.6);
            double left, right;
            switch (align)
            {
                case "center": left = xMm - wMm / 2; right = xMm + wMm / 2; break;
                case "right": left = xMm - wMm; right = xMm; break;
                default: left = xMm; right = xMm + wMm; break;
            }
            bool middle = valign != "baseline";
            double bottom = middle ? yMm - hMm / 2 : yMm;
            double top = middle ? yMm + hMm / 2 : yMm + hMm;

            var s = page.DrawRectangle(In(left), In(bottom), In(right), In(top));
            s.Text = text;
            NoFill(s);
            NoLine(s);
            try { s.CellsU["Char.Size"].FormulaU = $"{In(hMm)} in"; } catch { /* cell name varies */ }
            try { s.CellsU["Para.HorzAlign"].FormulaU = align == "center" ? "1" : align == "right" ? "2" : "0"; } catch { }
            try { s.CellsU["VerticalAlign"].FormulaU = middle ? "1" : "0"; } catch { }
            ApplyLayerStyle(s, layer ?? "ODIO-TEXT", isText: true);
            return s;
        }

        // Escape each path segment but keep the "/" between brand and model.
        private static string EscapeId(string id) =>
            string.Join("/", Array.ConvertAll(id.Split('/'), Uri.EscapeDataString));

        private static double In(double mm) => mm * MmToIn;

        private static void NoFill(VisioApi.Shape s) { try { s.CellsU["FillPattern"].FormulaU = "0"; } catch { } }
        private static void NoLine(VisioApi.Shape s) { try { s.CellsU["LinePattern"].FormulaU = "0"; } catch { } }
        private static void SetFill(VisioApi.Shape s, string hex)
        {
            try { s.CellsU["FillForegnd"].FormulaU = $"RGB({HexToRgb(hex)})"; s.CellsU["FillPattern"].FormulaU = "1"; }
            catch { }
        }

        private static void ApplyLayerStyle(VisioApi.Shape s, string layer, bool isText)
        {
            string rgb = IsBodyOrPin(layer) ? BodyPinRgb : TextRgb;
            try
            {
                if (!isText) s.CellsU["LineColor"].FormulaU = $"RGB({rgb})";
            }
            catch { }
            if (isText)
            {
                try { s.CellsU["Char.Color"].FormulaU = $"RGB({rgb})"; } catch { }
            }
        }

        private static bool IsBodyOrPin(string layer)
        {
            if (string.IsNullOrEmpty(layer)) return false;
            return layer.Equals("ODIO-BODY", StringComparison.OrdinalIgnoreCase)
                || layer.Equals("ODIO-PIN", StringComparison.OrdinalIgnoreCase)
                || layer.Equals("DEVICE", StringComparison.OrdinalIgnoreCase)
                || layer.Equals("PORTS", StringComparison.OrdinalIgnoreCase);
        }

        private static string HexToRgb(string hex)
        {
            hex = hex.TrimStart('#');
            if (hex.Length != 6) return "242,169,59";
            int r = Convert.ToInt32(hex.Substring(0, 2), 16);
            int g = Convert.ToInt32(hex.Substring(2, 2), 16);
            int b = Convert.ToInt32(hex.Substring(4, 2), 16);
            return $"{r},{g},{b}";
        }
    }
}
