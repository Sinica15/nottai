import { applyServerEvent } from "@pos/api-client";
import type { AgentId, ContextRef, Conversation, Message, RunnerInfo } from "@pos/contracts";
import { create } from "zustand";
import { api, client, initClient, qc } from "./api";

const LS = "pos.settings";
const saved = (() => { try { return JSON.parse(localStorage.getItem(LS) ?? "{}"); } catch { return {}; } })();
export type Section = "today" | "inbox" | "calendar" | "notes" | "workspaces" | "chats" | "tasks" | "settings";
export interface Approval { id: string; runId: string; toolName: string; input: unknown; status: string }

interface State {
  baseUrl: string; token: string; connected: boolean; error: string | null;
  section: Section; chatOpen: boolean; paletteOpen: boolean; theme: "auto" | "light" | "dark";
  conversations: Conversation[]; activeId: string | null; messages: Message[]; runners: RunnerInfo[]; activeRunId: string | null;
  approvals: Approval[];
  contextRefs: ContextRef[]; contextMode: "selected" | "workspace" | "related" | "global";
  activeWorkspaceId: string | null; openNoteId: string | null; openTaskId: string | null; chatWidth: number;
  /** Last text selection inside an assistant message, mapped to raw message offsets (for quote -> note). */
  quote: { messageId: string; conversationId: string; start: number; end: number; text: string } | null;
  focusMessageId: string | null;
  configure(baseUrl: string, token: string): void;
  set(p: Partial<State>): void;
  start(): () => void;
  select(id: string, focusMessageId?: string): Promise<void>;
  newChat(agent: AgentId, workspaceId?: string | null): Promise<string>;
  send(content: string, agent: AgentId): Promise<void>;
  cancel(): Promise<void>;
  toggleContext(ref: ContextRef): void;
  decide(id: string, decision: "approved" | "denied"): Promise<void>;
}

export const useStore = create<State>((set, get) => ({
  baseUrl: saved.baseUrl ?? "http://localhost:8787",
  token: saved.token ?? (import.meta.env.DEV ? (import.meta.env.VITE_DEV_API_TOKEN ?? "") : ""),
  connected: false, error: null, section: (saved.section && saved.section !== "canvas" ? saved.section as Section : "today"), chatOpen: saved.chatOpen ?? true, paletteOpen: false, theme: saved.theme ?? "auto",
  conversations: [], activeId: null, messages: [], runners: [], activeRunId: null, approvals: [],
  contextRefs: [], contextMode: "selected", activeWorkspaceId: null, openNoteId: null, openTaskId: null, chatWidth: saved.chatWidth ?? 400, quote: null, focusMessageId: null,
  configure(baseUrl, token) { localStorage.setItem(LS, JSON.stringify({ ...saved, baseUrl, token })); set({ baseUrl, token }); },
  set(p) {
    set(p);
    const { section, chatOpen, theme, chatWidth } = { ...get(), ...p };
    const s = JSON.parse(localStorage.getItem(LS) ?? "{}");
    localStorage.setItem(LS, JSON.stringify({ ...s, section, chatOpen, theme, chatWidth }));
  },
  start() {
    const { baseUrl, token } = get();
    if (!token) return () => {};
    const c = initClient(baseUrl, token);
    const refresh = async () => {
      try {
        const [conversations, runners, approvals] = await Promise.all([c.listConversations(), c.listRunners(), api.get<Approval[]>("/api/approvals")]);
        set({ conversations, runners, approvals, error: null });
        const id = get().activeId;
        if (id) set({ messages: await c.listMessages(id) });
        qc.invalidateQueries();
      } catch (e: any) { set({ error: String(e.message ?? e) }); }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsub = c.subscribe((ev) => {
      const id = get().activeId;
      if (ev.type === "conversation.updated") {
        set({ conversations: [ev.conversation, ...get().conversations.filter((x) => x.id !== ev.conversation.id)].sort((a, b) => b.updatedAt - a.updatedAt) });
      } else if (ev.type === "run.updated") {
        if (ev.run.conversationId === id) set({ activeRunId: ["queued", "running"].includes(ev.run.status) ? ev.run.id : null });
      } else if (ev.type === "entity.changed") {
        clearTimeout(timer); timer = setTimeout(() => qc.invalidateQueries(), 150);
      } else if (ev.type === "approval.requested") {
        set({ approvals: [...get().approvals.filter((a) => a.id !== ev.approval.id), ev.approval] });
      }
      if (id) set({ messages: applyServerEvent(get().messages, id, ev) });
    }, (connected) => { set({ connected }); if (connected) void refresh(); });
    const poll = setInterval(() => {
      c.listRunners().then((runners) => set({ runners })).catch(() => {});
      api.get<Approval[]>("/api/approvals").then((approvals) => set({ approvals })).catch(() => {});
    }, 4000);
    return () => { unsub(); clearInterval(poll); };
  },
  async select(id, focusMessageId) {
    set({ activeId: id, messages: [], activeRunId: null, chatOpen: true, focusMessageId: focusMessageId ?? null });
    const messages = await client.listMessages(id);
    set({ messages, activeRunId: messages.find((m) => m.status === "streaming")?.runId ?? null });
  },
  async newChat(agent, workspaceId) {
    const conv = await client.createConversation({ agent, title: "New chat" });
    if (workspaceId) await api.post("/api/relations", { fromType: "conversation", fromId: conv.id, toType: "workspace", toId: workspaceId, kind: "part_of" });
    await get().select(conv.id);
    return conv.id;
  },
  async send(content, agent) {
    const id = get().activeId; if (!id) return;
    const { contextRefs, contextMode } = get();
    try {
      const r = await client.sendMessage(id, { content, agent, contextRefs: contextRefs.length ? contextRefs : undefined, contextMode: contextRefs.length || contextMode !== "selected" ? contextMode : undefined });
      set({ activeRunId: r.run.id, error: null });
    } catch (e: any) { set({ error: String(e.message ?? e) }); }
  },
  async cancel() { const r = get().activeRunId; if (r) await client.cancelRun(r); },
  toggleContext(ref) {
    const has = get().contextRefs.some((r) => r.type === ref.type && r.id === ref.id);
    set({ contextRefs: has ? get().contextRefs.filter((r) => !(r.type === ref.type && r.id === ref.id)) : [...get().contextRefs, ref] });
  },
  async decide(id, decision) {
    await api.post(`/api/approvals/${id}/decide`, { decision });
    set({ approvals: get().approvals.filter((a) => a.id !== id) });
  },
}));
