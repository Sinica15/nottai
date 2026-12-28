/**
 * Shared UI kit for Keep-style boards (Knowledge, Workspaces, …). Build new boards from these
 * instead of copying markup, so selection, tiles, dialogs and chips stay identical everywhere.
 * Styles are the `.keep/.kcard/.kcheck/.kcols/.modal` rules in ../styles.css.
 */
export { TileBoard, columns, type TileGroup } from "./TileBoard";
export { Tile, Chip, TileFoot } from "./Tile";
export { useSelection } from "./useSelection";
export { Modal, Confirm } from "./Modal";
export { BulkBar } from "./BulkBar";
export { useAutosave } from "./useAutosave";
export { WorkspacePicker } from "./WorkspacePicker";
export { Select, Badge, type Opt, type Tone } from "./Select";
export { WS_STATUS, INTEREST, TASK_STATUS, PRIORITY, NOTE_KIND } from "./presets";
export { CoverImg } from "./CoverImg";
