import type { Activity } from "@pos/contracts";
import { create } from "zustand";

/** Long jobs that run inside this window only (local image generation); the server lists its own through /api/activity. */
export const useLocalJobs = create<{ jobs: Activity[]; start(kind: Activity["kind"], title: string): () => void }>((set) => ({
  jobs: [],
  start(kind, title) {
    const id = crypto.randomUUID();
    set((s) => ({ jobs: [...s.jobs, { id, kind, title, startedAt: Date.now() }] }));
    return () => set((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) }));
  },
}));
