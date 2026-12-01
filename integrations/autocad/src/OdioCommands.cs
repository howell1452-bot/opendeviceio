using System;
using System.Net.Http;
using System.Collections.Generic;
using Autodesk.AutoCAD.ApplicationServices;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.EditorInput;
using Autodesk.AutoCAD.Geometry;
using Autodesk.AutoCAD.Runtime;
using Newtonsoft.Json;
using AcadColor = Autodesk.AutoCAD.Colors.Color;
using AcadColorMethod = Autodesk.AutoCAD.Colors.ColorMethod;

[assembly: CommandClass(typeof(OpenDeviceIO.AutoCAD.OdioCommands))]

namespace OpenDeviceIO.AutoCAD
{
    /// <summary>
    /// ODIOIMPORT command: pull a device's DrawProgram from the OpenDeviceIO API
    /// (?format=draw) and draw its schematic block(s) into the active drawing.
    /// Layout is computed server-side from the .odio file (single source), so this
    /// add-in only translates DrawOps -> AutoCAD entities. 1 drawing unit = 1 mm.
    ///
    /// When a device has expandable pins (a poles[] map or a pinout from the
    /// library), both a collapsed and an _EXPANDED block definition are created.
    /// ODIOPINS swaps the selected insert between those two, keeping attribute
    /// values and the insertion point. AutoCAD LT cannot load this add-in; LT
    /// users INSERT the sibling definition from the DXF instead. A bare channel
    /// count is not a pin map.
    /// </summary>
    public class OdioCommands
    {
        private static readonly HttpClient Http = new HttpClient();

        private const string LayerBody = "ODIO-BODY";
        private const string LayerPin = "ODIO-PIN";
        private const string LayerText = "ODIO-TEXT";
        private const string LayerAttr = "ODIO-ATTR";
        private const string LayerConnType = "ODIO-CONN-TYPE";
        private const string ExpandedSuffix = "_EXPANDED";

        private static string ApiBase =>
            Environment.GetEnvironmentVariable("ODIO_API_BASE") ?? "https://opendeviceio.org";

        [CommandMethod("ODIOIMPORT")]
        public void OdioImport()
        {
            Document doc = Application.DocumentManager.MdiActiveDocument;
            if (doc == null) return;
            Editor ed = doc.Editor;
            Database db = doc.Database;

            var idRes = ed.GetString(new PromptStringOptions("\nOpenDeviceIO device id (e.g. crestron/dm-md8x8): ") { AllowSpaces = false });
            if (idRes.Status != PromptStatus.OK || string.IsNullOrWhiteSpace(idRes.StringResult)) return;
            string id = idRes.StringResult.Trim();

            DocumentPrograms doc2;
            try
            {
                string url = $"{ApiBase}/api/v1/devices/{EscapeId(id)}?format=draw";
                ed.WriteMessage($"\nFetching {url} ...");
                string json = Http.GetStringAsync(url).GetAwaiter().GetResult();
                doc2 = JsonConvert.DeserializeObject<DocumentPrograms>(json);
            }
            catch (System.Exception ex)
            {
                ed.WriteMessage($"\nODIO: fetch/parse failed: {ex.Message}");
                return;
            }
            if (doc2 == null || doc2.Programs == null || doc2.Programs.Count == 0)
            {
                ed.WriteMessage("\nODIO: no blocks returned for that id.");
                return;
            }

            string pinView = "Collapsed";
            if (doc2.HasExpandablePins)
            {
                var ko = new PromptKeywordOptions("\nPin view") { AllowNone = true };
                ko.Keywords.Add("Collapsed");
                ko.Keywords.Add("Expanded");
                ko.Keywords.Add("Both");
                ko.Keywords.Default = "Collapsed";
                var kr = ed.GetKeywords(ko);
                if (kr.Status == PromptStatus.OK && !string.IsNullOrEmpty(kr.StringResult))
                    pinView = kr.StringResult;
                else if (kr.Status != PromptStatus.OK && kr.Status != PromptStatus.None)
                    return;
            }

            var ptRes = ed.GetPoint("\nInsertion point: ");
            if (ptRes.Status != PromptStatus.OK) return;
            Point3d basePt = ptRes.Value;

            const double blockGapMm = 40.0;
            int drawn = 0;
            using (Transaction tr = db.TransactionManager.StartTransaction())
            {
                EnsureOdiosLayers(db, tr);

                var bt = (BlockTable)tr.GetObject(db.BlockTableId, OpenMode.ForRead);
                var ms = (BlockTableRecord)tr.GetObject(bt[BlockTableRecord.ModelSpace], OpenMode.ForWrite);

                double cursorX = 0.0;
                for (int i = 0; i < doc2.Programs.Count; i++)
                {
                    DrawProgram program = doc2.Programs[i];
                    DrawProgram expanded =
                        doc2.HasExpandablePins && doc2.ExpandedPrograms != null && i < doc2.ExpandedPrograms.Count
                            ? doc2.ExpandedPrograms[i]
                            : null;

                    string collapsedName = UniqueBlockName(bt, BlockName(program.Title));
                    ObjectId collapsedId = BuildBlock(db, tr, bt, collapsedName, program);
                    ObjectId? expandedId = null;
                    if (expanded != null)
                    {
                        string expandedName = UniqueBlockName(bt, collapsedName + ExpandedSuffix);
                        expandedId = BuildBlock(db, tr, bt, expandedName, expanded);
                    }

                    bool insertCollapsed = !string.Equals(pinView, "Expanded", StringComparison.OrdinalIgnoreCase);
                    bool insertExpanded = expandedId.HasValue &&
                        (string.Equals(pinView, "Expanded", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(pinView, "Both", StringComparison.OrdinalIgnoreCase));

                    if (insertCollapsed)
                    {
                        InsertBlock(tr, ms, collapsedId, new Point3d(basePt.X + cursorX, basePt.Y, 0));
                        drawn++;
                        if (insertExpanded) cursorX += program.Width + blockGapMm;
                    }
                    if (insertExpanded && expandedId.HasValue)
                    {
                        double w = expanded != null ? expanded.Width : program.Width;
                        InsertBlock(tr, ms, expandedId.Value, new Point3d(basePt.X + cursorX, basePt.Y, 0));
                        drawn++;
                        cursorX += w + blockGapMm;
                    }
                    else
                    {
                        cursorX += program.Width + blockGapMm;
                    }
                }

                // Cable annotations beneath the row.
                double cy = -16.0;
                foreach (CableAnnotation c in doc2.Cables ?? new List<CableAnnotation>())
                {
                    var t = new MText
                    {
                        Contents = c.Label ?? "",
                        TextHeight = 2.0,
                        Location = new Point3d(basePt.X, basePt.Y + cy, 0),
                        Attachment = AttachmentPoint.TopLeft,
                        Layer = LayerText
                    };
                    ApplyByLayer(t);
                    ms.AppendEntity(t);
                    tr.AddNewlyCreatedDBObject(t, true);
                    cy -= 7.2;
                }

                tr.Commit();
            }
            ed.WriteMessage($"\nODIO: imported {drawn} block(s) for '{id}'.");
            if (doc2.HasExpandablePins)
                ed.WriteMessage("\nODIO: type ODIOPINS to switch a selected block between collapsed and expanded pins.");
        }

        /// <summary>
        /// Swap the selected ODIO block between its collapsed and _EXPANDED
        /// definitions, keeping the insertion point, scale, rotation, and attribute values.
        /// </summary>
        [CommandMethod("ODIOPINS")]
        public void OdioPins()
        {
            Document doc = Application.DocumentManager.MdiActiveDocument;
            if (doc == null) return;
            Editor ed = doc.Editor;
            Database db = doc.Database;

            var peo = new PromptEntityOptions("\nSelect an OpenDeviceIO block: ");
            peo.SetRejectMessage("\nOnly a block reference can be swapped.");
            peo.AddAllowedClass(typeof(BlockReference), exactMatch: false);
            var per = ed.GetEntity(peo);
            if (per.Status != PromptStatus.OK) return;

            using (Transaction tr = db.TransactionManager.StartTransaction())
            {
                var br = (BlockReference)tr.GetObject(per.ObjectId, OpenMode.ForWrite);
                var bt = (BlockTable)tr.GetObject(db.BlockTableId, OpenMode.ForRead);
                string name = br.Name;
                string sibling = SiblingBlockName(name);
                if (string.IsNullOrEmpty(sibling) || !bt.Has(sibling))
                {
                    ed.WriteMessage($"\nODIO: no sibling pin-view block for '{name}'. Import a device with expandable pins first.");
                    return;
                }

                var values = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                foreach (ObjectId aid in br.AttributeCollection)
                {
                    if (aid.IsErased) continue;
                    var ar = (AttributeReference)tr.GetObject(aid, OpenMode.ForRead);
                    if (!string.IsNullOrEmpty(ar.Tag)) values[ar.Tag] = ar.TextString ?? "";
                }

                // Erase existing attribs before retargeting the reference.
                var attribIds = new List<ObjectId>();
                foreach (ObjectId aid in br.AttributeCollection) attribIds.Add(aid);
                foreach (ObjectId aid in attribIds)
                {
                    if (aid.IsErased) continue;
                    var ar = (AttributeReference)tr.GetObject(aid, OpenMode.ForWrite);
                    ar.Erase();
                }

                ObjectId siblingId = bt[sibling];
                br.BlockTableRecord = siblingId;
                AttachAttributes(tr, siblingId, br);
                foreach (ObjectId aid in br.AttributeCollection)
                {
                    var ar = (AttributeReference)tr.GetObject(aid, OpenMode.ForWrite);
                    if (!string.IsNullOrEmpty(ar.Tag) && values.TryGetValue(ar.Tag, out string val))
                        ar.TextString = val;
                }

                tr.Commit();
                ed.WriteMessage($"\nODIO: switched '{name}' to '{sibling}'.");
            }
        }

        private static string SiblingBlockName(string name)
        {
            if (string.IsNullOrEmpty(name)) return null;
            if (name.EndsWith(ExpandedSuffix, StringComparison.OrdinalIgnoreCase))
                return name.Substring(0, name.Length - ExpandedSuffix.Length);
            return name + ExpandedSuffix;
        }

        private static void InsertBlock(Transaction tr, BlockTableRecord ms, ObjectId btrId, Point3d at)
        {
            var br = new BlockReference(at, btrId) { Layer = LayerBody };
            ApplyByLayer(br);
            ms.AppendEntity(br);
            tr.AddNewlyCreatedDBObject(br, true);
            AttachAttributes(tr, btrId, br);
        }

        /// <summary>Create a BlockTableRecord from a DrawProgram and return its id.</summary>
        private static ObjectId BuildBlock(Database db, Transaction tr, BlockTable bt, string name, DrawProgram program)
        {
            var btr = new BlockTableRecord { Name = name, Origin = Point3d.Origin };
            bt.UpgradeOpen();
            ObjectId btrId = bt.Add(btr);
            tr.AddNewlyCreatedDBObject(btr, true);

            foreach (DrawOp op in program.Ops)
            {
                foreach (Entity e in ToEntities(op))
                {
                    btr.AppendEntity(e);
                    tr.AddNewlyCreatedDBObject(e, true);
                }
            }
            foreach (DrawField field in program.Fields ?? new List<DrawField>())
            {
                var ad = ToAttributeDefinition(field);
                btr.AppendEntity(ad);
                tr.AddNewlyCreatedDBObject(ad, true);
            }
            return btrId;
        }

        /// <summary>Copy ATTDEFs onto a BlockReference so they show in Properties / ATTEDIT.</summary>
        private static void AttachAttributes(Transaction tr, ObjectId btrId, BlockReference br)
        {
            var btr = (BlockTableRecord)tr.GetObject(btrId, OpenMode.ForRead);
            foreach (ObjectId id in btr)
            {
                if (!(tr.GetObject(id, OpenMode.ForRead) is AttributeDefinition ad) || ad.Constant) continue;
                var ar = new AttributeReference();
                ar.SetAttributeFromBlock(ad, br.BlockTransform);
                ApplyByLayer(ar);
                br.AttributeCollection.AppendAttribute(ar);
                tr.AddNewlyCreatedDBObject(ar, true);
            }
        }

        private static AttributeDefinition ToAttributeDefinition(DrawField field)
        {
            var ad = new AttributeDefinition
            {
                Position = new Point3d(field.X, field.Y, 0),
                Height = field.H > 0 ? field.H : 2.8,
                Tag = field.Tag ?? "TAG",
                Prompt = field.Prompt ?? field.Tag ?? "",
                TextString = field.Value ?? "",
                Invisible = !field.Visible,
                Constant = false,
                Preset = field.Preset,
                Layer = string.IsNullOrEmpty(field.Layer) ? LayerAttr : field.Layer,
                Justify = MapAttrJustify(field.Align, field.Valign)
            };
            if (ad.Justify != AttachmentPoint.BaseLeft && ad.Justify != AttachmentPoint.BottomLeft)
                ad.AlignmentPoint = ad.Position;
            ApplyByLayer(ad);
            return ad;
        }

        private static AttachmentPoint MapAttrJustify(string align, string valign)
        {
            bool middle = valign != "baseline";
            switch (align)
            {
                case "center": return middle ? AttachmentPoint.MiddleCenter : AttachmentPoint.BaseCenter;
                case "right": return middle ? AttachmentPoint.MiddleRight : AttachmentPoint.BaseRight;
                default: return middle ? AttachmentPoint.MiddleLeft : AttachmentPoint.BaseLeft;
            }
        }

        private static IEnumerable<Entity> ToEntities(DrawOp op)
        {
            switch (op.Op)
            {
                case "rect":
                    foreach (var e in RoundedRect(op.X, op.Y, op.W, op.H, op.CornerRadius, op.Layer ?? LayerBody))
                        yield return e;
                    yield break;
                case "line":
                    yield return ByLayer(new Line(new Point3d(op.X1, op.Y1, 0), new Point3d(op.X2, op.Y2, 0)) { Layer = op.Layer ?? LayerPin });
                    yield break;
                case "circle":
                    yield return ByLayer(new Circle(new Point3d(op.X, op.Y, 0), Vector3d.ZAxis, op.R) { Layer = op.Layer ?? LayerPin });
                    yield break;
                case "text":
                    // Tagged text is backed by an AttributeDefinition from Fields.
                    if (!string.IsNullOrEmpty(op.Tag)) yield break;
                    yield return ByLayer(new MText
                    {
                        Contents = op.Value ?? "",
                        TextHeight = op.H,
                        Location = new Point3d(op.X, op.Y, 0),
                        Attachment = MapAttachment(op.Align, op.Valign),
                        // Native font metrics are narrower than the server's 0.95
                        // sizing estimate, so text fits without truncation/wrapping.
                        Layer = op.Layer ?? LayerText
                    });
                    yield break;
                case "connection":
                    // AutoCAD has no connection-point primitive; the stub line +
                    // terminal circle already mark it.
                    yield break;
                default:
                    yield break;
            }
        }

        /// <summary>Sharp rectangle, or 4 lines + 4 arcs (angles in radians) when rounded.</summary>
        private static IEnumerable<Entity> RoundedRect(double x, double y, double w, double h, double r, string layer)
        {
            r = Math.Min(Math.Max(0, r), Math.Min(w, h) / 2.0);
            if (r <= 0)
            {
                var pl = new Polyline();
                pl.AddVertexAt(0, new Point2d(x, y), 0, 0, 0);
                pl.AddVertexAt(1, new Point2d(x + w, y), 0, 0, 0);
                pl.AddVertexAt(2, new Point2d(x + w, y + h), 0, 0, 0);
                pl.AddVertexAt(3, new Point2d(x, y + h), 0, 0, 0);
                pl.Closed = true;
                pl.Layer = layer;
                yield return ByLayer(pl);
                yield break;
            }
            yield return ByLayer(new Line(new Point3d(x + r, y, 0), new Point3d(x + w - r, y, 0)) { Layer = layer });
            yield return ByLayer(new Arc(new Point3d(x + w - r, y + r, 0), r, Deg(270), Deg(360)) { Layer = layer });
            yield return ByLayer(new Line(new Point3d(x + w, y + r, 0), new Point3d(x + w, y + h - r, 0)) { Layer = layer });
            yield return ByLayer(new Arc(new Point3d(x + w - r, y + h - r, 0), r, Deg(0), Deg(90)) { Layer = layer });
            yield return ByLayer(new Line(new Point3d(x + w - r, y + h, 0), new Point3d(x + r, y + h, 0)) { Layer = layer });
            yield return ByLayer(new Arc(new Point3d(x + r, y + h - r, 0), r, Deg(90), Deg(180)) { Layer = layer });
            yield return ByLayer(new Line(new Point3d(x, y + h - r, 0), new Point3d(x, y + r, 0)) { Layer = layer });
            yield return ByLayer(new Arc(new Point3d(x + r, y + r, 0), r, Deg(180), Deg(270)) { Layer = layer });
        }

        private static double Deg(double degrees) => degrees * Math.PI / 180.0;

        private static AttachmentPoint MapAttachment(string align, string valign)
        {
            bool middle = valign != "baseline";
            switch (align)
            {
                case "center": return middle ? AttachmentPoint.MiddleCenter : AttachmentPoint.BottomCenter;
                case "right": return middle ? AttachmentPoint.MiddleRight : AttachmentPoint.BottomRight;
                default: return middle ? AttachmentPoint.MiddleLeft : AttachmentPoint.BottomLeft;
            }
        }

        private static void EnsureOdiosLayers(Database db, Transaction tr)
        {
            // ACI 3 = green (body + pins, matching Austin's example). ACI 7 = default
            // white/black for text. Users restyle the block by changing these layer colours.
            EnsureLayer(db, tr, LayerBody, 3);
            EnsureLayer(db, tr, LayerPin, 3);
            EnsureLayer(db, tr, LayerText, 7);
            EnsureLayer(db, tr, LayerAttr, 7);
            EnsureLayer(db, tr, LayerConnType, 7);
        }

        private static void EnsureLayer(Database db, Transaction tr, string name, short colorIndex)
        {
            var lt = (LayerTable)tr.GetObject(db.LayerTableId, OpenMode.ForRead);
            if (lt.Has(name)) return;
            lt.UpgradeOpen();
            var ltr = new LayerTableRecord
            {
                Name = name,
                Color = AcadColor.FromColorIndex(AcadColorMethod.ByAci, colorIndex)
            };
            lt.Add(ltr);
            tr.AddNewlyCreatedDBObject(ltr, true);
        }

        private static T ByLayer<T>(T e) where T : Entity
        {
            ApplyByLayer(e);
            return e;
        }

        private static void ApplyByLayer(Entity e)
        {
            e.Color = AcadColor.FromColorIndex(AcadColorMethod.ByLayer, 256);
            e.LineWeight = LineWeight.ByLayer;
            try { e.Linetype = "ByLayer"; } catch { /* table may not be writable yet; default is ByLayer */ }
        }

        // Escape each path segment but keep the "/" between brand and model.
        private static string EscapeId(string id) =>
            string.Join("/", Array.ConvertAll(id.Split('/'), Uri.EscapeDataString));

        private static string BlockName(string title)
        {
            if (string.IsNullOrWhiteSpace(title)) return "ODIO_DEVICE";
            var chars = title.ToUpperInvariant().ToCharArray();
            for (int i = 0; i < chars.Length; i++)
                if (!char.IsLetterOrDigit(chars[i])) chars[i] = '_';
            string s = new string(chars).Trim('_');
            return string.IsNullOrEmpty(s) ? "ODIO_DEVICE" : "ODIO_" + s;
        }

        private static string UniqueBlockName(BlockTable bt, string baseName)
        {
            string name = baseName;
            int n = 1;
            while (bt.Has(name)) name = $"{baseName}_{++n}";
            return name;
        }
    }
}
