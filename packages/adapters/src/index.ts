// Public API for @opendeviceio/adapters.

export * from "./types.js";
export {
  CONNECTOR_MAP,
  SIGNAL_MAP,
  mapConnector,
  mapSignalType
} from "./mappings.js";
export { EasySchematicAdapter } from "./easyschematic.js";
export { DxfAdapter, COLOR_BYLAYER, DXF_LAYERS } from "./dxf.js";
export { AvcadAdapter } from "./stubs.js";
export { TableSvgAdapter, renderTableSvg } from "./table-svg.js";
export { TableHtmlAdapter, renderTableHtml } from "./table-html.js";
export {
  buildDeviceProgram,
  buildDevicePrograms,
  uniqueRowCount,
  totalRowCount,
  buildDeviceProgramPair,
  LAYER_BODY,
  LAYER_PIN,
  LAYER_TEXT,
  LAYER_ATTR,
  LAYER_CONN_TYPE,
  type DrawProgram,
  type DrawProgramIdentity,
  type DrawField,
  type DrawOp,
  type DrawAlign,
  type DocumentPrograms
} from "./drawops.js";
export {
  buildIoTable,
  IO_GROUP_ORDER,
  type IoTable,
  type IoTableRow,
  type IoTableSection,
  type IoTableComponent,
  type IoGroup
} from "./table.js";
export {
  buildBlockModel,
  blockTitle,
  prettifyConnector,
  connectorTypeLabel,
  powerSubtitle,
  powerInputPin,
  blockPortType,
  connectorAbbrev,
  BIDI_TYPE_TAG,
  type BlockModel,
  type BlockPort,
  type BlockDeviceView
} from "./block.js";
export {
  expandConnectors,
  expandPort,
  countedLabel,
  pinInstances,
  isExpandableConnector,
  deviceHasExpandablePins,
  PRIMARY_DOMAIN_PRIORITY,
  type ExpandedConnector,
  type PortDirection,
  type SignalView,
  type PinView
} from "./ports.js";
export { adapters, adapterIds, getAdapter } from "./registry.js";
