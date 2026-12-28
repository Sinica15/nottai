import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** True inside the Tauri window; in a plain browser (`pnpm dev:desktop:web`) native features are unavailable. */
export const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export type ComponentItem = {
  id: string; name: string; kind: string; group: string; description: string; note: string;
  family: string | null; variant: string | null; available: boolean; download_bytes: number; installed: boolean; installed_bytes: number; path: string | null;
};
export type ComponentsOverview = { dir: string; total_bytes: number; free_bytes: number; items: ComponentItem[] };

export const components = {
  overview: () => invoke<ComponentsOverview>("components_overview"),
  install: (id: string) => invoke<void>("component_install", { id }),
  cancel: (id: string) => invoke<void>("component_cancel", { id }),
  remove: (id: string) => invoke<void>("component_remove", { id }),
  setDir: (path: string) => invoke<void>("components_set_dir", { path }),
  reveal: () => invoke<void>("components_reveal"),
  onProgress: (cb: (p: { id: string; downloaded: number; total: number }) => void) => listen<{ id: string; downloaded: number; total: number }>("component-progress", (e) => cb(e.payload)),
};

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} Б`;
  const units = ["КБ", "МБ", "ГБ", "ТБ"]; let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export type WorkerStatus = { configured: boolean; enabled: boolean; running: boolean; state: string; processed: number; failed: number; last_error: string | null };
export const worker = {
  status: () => invoke<WorkerStatus>("worker_status"),
  enable: (server: string, token: string, tokenId: string) => invoke<void>("worker_enable", { server, token, tokenId }),
  /** Stops the worker; returns the id of its server-side token so it can be revoked. */
  disable: () => invoke<string | null>("worker_disable"),
};

/** Short-video download by link (yt-dlp, optional component). `download` leaves the file in a temp folder; `take` returns its bytes and deletes it. */
export const video = {
  download: (url: string) => invoke<{ name: string; title: string; size: number }>("video_download", { url }),
  take: async (name: string) => new Uint8Array(await invoke<ArrayBuffer>("video_take", { name })),
};

/** Local image generation (sd-cli + a small model, both optional components). Returns PNG bytes. */
export const imagegen = {
  generate: async (prompt: string, opts: { seed?: number; model?: "sdxs" | "turbo" } = {}) =>
    new Uint8Array(await invoke<ArrayBuffer>("generate_image", { prompt, seed: opts.seed ?? null, model: opts.model ?? null })),
  cancel: () => invoke<void>("image_cancel"),
};
