// The only place that knows BlockSuite (0.22.x). Everything else talks to the Y.Doc, which mirrors the server's copy.
import "@toeverything/theme/style.css";
import "@toeverything/theme/fonts.css";
import { getInternalStoreExtensions } from "@blocksuite/affine/extensions/store";
import { getInternalViewExtensions } from "@blocksuite/affine/extensions/view";
import { StoreExtensionManager, ViewExtensionManager } from "@blocksuite/affine/ext-loader";
import { BlockStdScope } from "@blocksuite/affine/std";
import { DefaultTool } from "@blocksuite/affine/blocks/surface";
import { BrushTool, EraserTool } from "@blocksuite/affine/gfx/brush";
import { PanTool } from "@blocksuite/affine/gfx/pointer";
import { TextTool } from "@blocksuite/affine/gfx/text";
import { GfxControllerIdentifier } from "@blocksuite/affine/std/gfx";
import { TestWorkspace } from "@blocksuite/affine/store/test";
import * as Y from "yjs";
import { client } from "../api";

const TOOLS = { select: DefaultTool, hand: PanTool, text: TextTool, pen: BrushTool, eraser: EraserTool };
export type BoardTool = keyof typeof TOOLS;

const storeExtensions = new StoreExtensionManager(getInternalStoreExtensions()).get("store");
const views = new ViewExtensionManager(getInternalViewExtensions());

/** Images pasted onto a board are stored on the server, not in the window's memory. */
const headers = () => ({ authorization: `Bearer ${client.cfg.token}` });
const blobUrl = () => `${client.cfg.baseUrl}/api/studio/blobs`;
const blobSource = {
  name: "personal-os", readonly: false,
  async get(key: string) { const r = await fetch(`${blobUrl()}?key=${encodeURIComponent(key)}`, { headers: headers() }); return r.ok ? r.blob() : null; },
  async set(key: string, value: Blob) {
    const data = await new Promise<string>((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result).split(",")[1] ?? ""); f.onerror = () => rej(f.error); f.readAsDataURL(value); });
    const r = await fetch(blobUrl(), { method: "PUT", headers: { ...headers(), "content-type": "application/json" }, body: JSON.stringify({ key, data, mime: value.type }) });
    if (!r.ok) throw new Error("image upload failed");
    return key;
  },
  async delete() {}, async list() { return [] as string[]; },
};

/** Opens a replica of a board from the server's state. */
export function openDoc(docId: string, state: Uint8Array) {
  const ws = new TestWorkspace({ id: "pos-" + docId, blobSources: { main: blobSource } } as { id: string });
  ws.storeExtensions = storeExtensions;
  ws.meta.initialize();
  const doc = ws.createDoc(docId);
  const spaceDoc = doc.spaceDoc as Y.Doc;
  Y.applyUpdate(spaceDoc, state, "remote");
  doc.load();
  return { doc, spaceDoc, dispose: () => { try { ws.dispose?.(); } catch { /* already gone */ } } };
}

export function mountEditor(doc: ReturnType<typeof openDoc>["doc"], mode: "page" | "edgeless", container: HTMLElement, onSelect: (ids: string[]) => void) {
  const std = new BlockStdScope({ store: doc.getStore(), extensions: views.get(mode) });
  const host = std.render();
  const viewport = document.createElement("div");
  viewport.className = mode === "edgeless" ? "affine-edgeless-viewport" : "affine-page-viewport";
  viewport.append(host);
  container.replaceChildren(viewport);
  const gfx = () => (mode === "edgeless" ? std.get(GfxControllerIdentifier) : null);
  let sub: { unsubscribe(): void } | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  // the board is a wall of stickers: no "draw a connection" arrows around the selected one (they live in a shadow root)
  const hideArrows = () => {
    const root = container.querySelector("edgeless-selected-rect")?.shadowRoot;
    if (!root || root.querySelector("style[data-pos]")) return;
    const style = document.createElement("style"); style.dataset.pos = ""; style.textContent = "edgeless-auto-complete { display: none !important; }";
    root.append(style);
  };
  const attach = (tries: number) => {
    try {
      const g = gfx(); if (!g?.viewport?.width) throw new Error("not ready");
      sub = g.selection.slots.updated.subscribe(() => { setTimeout(hideArrows, 50); onSelect([...g.selection.selectedIds]); });
      // elements and the final size of the pane arrive a moment after the viewport does
      timer = setTimeout(() => g.fitToScreen({ padding: [80, 80, 80, 80] }), 300);
    } catch { if (tries < 40 && mode === "edgeless") timer = setTimeout(() => attach(tries + 1), 100); }
  };
  attach(0);
  return {
    tool: (name: BoardTool) => { try { gfx()?.tool.setTool(TOOLS[name], name === "hand" ? { panning: false } : undefined); } catch { /* page mode */ } },
    zoom: (factor: number) => { try { const v = gfx()?.viewport; v?.setZoom(v.zoom * factor); } catch { /* page mode */ } },
    /** Board coordinates of a point of the window (null while there is no board). */
    at: (clientX: number, clientY: number): { x: number; y: number } | null => {
      try { const p = gfx()?.viewport.toModelCoordFromClientCoord([clientX, clientY]); return p ? { x: p[0], y: p[1] } : null; } catch { return null; }
    },
    /** Board coordinates of the middle of what is on screen. */
    center: (): { x: number; y: number } => { const v = gfx()?.viewport; return { x: v?.centerX ?? 0, y: v?.centerY ?? 0 }; },
    fit: () => { try { gfx()?.fitToScreen({ padding: [80, 80, 80, 80], smooth: true }); } catch { /* page mode */ } },
    select: (ids: string[]) => { try { gfx()?.selection.set({ elements: ids, editing: false }); } catch { /* page mode */ } },
    unmount: () => { clearTimeout(timer); sub?.unsubscribe(); try { std.unmount(); } catch { /* already */ } container.replaceChildren(); },
  };
}
