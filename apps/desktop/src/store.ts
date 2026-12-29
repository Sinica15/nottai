import { applyServerEvent } from "@pos/api-client";
import type { AgentId, ContextRef, Conversation, Message, RunnerInfo, StudioMode, StudioScope } from "@pos/contracts";
import { create } from "zustand";
import { api, client, initClient, qc } from "./api";

const LS = "pos.settings";
const saved = (() => { try { return JSON.parse(localStorage.getItem(LS) ?? "{}"); } catch { return {}; } })();
export type Section = "today" | "inbox" | "calendar" | "notes" | "workspaces" | "chats" | "tasks" | "settings";
export interface Approval { id: string; runId: string; toolName: string; input: unknown; status: string }

interface State {
  baseUrl: string; token: string; connected: boolean; error: string | null;
  section: Section; chatOpen: boolean; navCollapsed: boolean; paletteOpen: boolean; theme: "auto" | "light" | "dark";
  conversations: Conversation[]; activeId: string | null; messages: Message[]; runners: RunnerInfo[]; activeRunId: string | null;
  approvals: Approval[];
  openNote: { id: string; title: string; sensitive: boolean; add: (text: string) => void; body: () => string; set: (body: string) => void } | null;
  contextRefs: ContextRef[]; contextMode: "selected" | "workspace" | "related" | "global";
  activeWorkspaceId: string | null; openNoteId: string | null; openTaskId: string | null; chatWidth: number;
  /** Last text selection inside an assistant message, mapped to raw message offsets (for quote -> note). */
  quote: { messageId: string; conversationId: string; start: number; end: number; text: string } | null;
  focusMessageId: string | null;
  /** Project view, and the board on screen with its selection (sent with chat messages while a board is shown). */
  wsView: "list" | "board";
  studioDocId: string | null; studioSelection: string[]; studioMode: StudioMode; studioScope: StudioScope;
  configure(baseUrl: string, token: string): void;
  set(p: Partial<State>): void;
  start(): () => void;
  select(id: string, focusMessageId?: string): Promise<void>;
  newChat(): void;
  forget(id: string): void;
  removeChat(id: string): Promise<void>;
  /** Entering a project switches the chat to that project's latest one (or to none). */
  followProject(projectId: string): void;
  send(content: string, agent: AgentId, harness?: string): Promise<void>;
  cancel(): Promise<void>;
  toggleContext(ref: ContextRef): void;
  decide(id: string, decision: "approved" | "denied"): Promise<void>;
}

/** What a passage dragged out of the chat carries besides its text. */
export const QUOTE_TYPE = "application/x-pos-quote";

/** The project on screen, if any: chats are listed and created for it. */
export const currentProject = (s: { section: Section; activeWorkspaceId: string | null }) => (s.section === "workspaces" ? s.activeWorkspaceId : null);

export const useStore = create<State>((set, get) => ({
  baseUrl: saved.baseUrl ?? "http://localhost:8787",
  token: saved.token ?? (import.meta.env.DEV ? (import.meta.env.VITE_DEV_API_TOKEN ?? "") : ""),
  connected: false, error: null, section: (saved.section && !["canvas", "studio"].includes(saved.section) ? saved.section as Section : "today"), chatOpen: saved.chatOpen ?? true, navCollapsed: saved.navCollapsed ?? false, paletteOpen: false, theme: saved.theme ?? "auto",
  conversations: [], activeId: null, messages: [], runners: [], activeRunId: null, approvals: [],
  openNote: null, contextRefs: [], contextMode: "selected", activeWorkspaceId: null, openNoteId: null, openTaskId: null, chatWidth: saved.chatWidth ?? 400, quote: null, focusMessageId: null,
  wsView: saved.wsView ?? "list", studioDocId: null, studioSelection: [], studioMode: saved.studioMode ?? "edit", studioScope: "neighbors",
  configure(baseUrl, token) { localStorage.setItem(LS, JSON.stringify({ ...saved, baseUrl, token })); set({ baseUrl, token }); },
  set(p) {
    set(p);
    const { section, chatOpen, navCollapsed, theme, chatWidth, wsView, studioMode } = { ...get(), ...p };
    const s = JSON.parse(localStorage.getItem(LS) ?? "{}");
    localStorage.setItem(LS, JSON.stringify({ ...s, section, chatOpen, navCollapsed, theme, chatWidth, wsView, studioMode }));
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
        if (ev.entity === "conversation" && ev.op === "delete") get().forget(ev.id);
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
    // a chat without a project that is opened inside one becomes that project's chat
    const projectId = currentProject(get()), conv = get().conversations.find((c) => c.id === id);
    if (projectId && conv && !conv.workspaceId) {
      set({ conversations: get().conversations.map((c) => (c.id === id ? { ...c, workspaceId: projectId } : c)) });
      await api.post("/api/relations", { fromType: "conversation", fromId: id, toType: "workspace", toId: projectId, kind: "part_of" }).catch(() => {});
    }
    const messages = await client.listMessages(id);
    set({ messages, activeRunId: messages.find((m) => m.status === "streaming")?.runId ?? null });
  },
  followProject(projectId) {
    const { conversations, activeId } = get();
    if (conversations.find((c) => c.id === activeId)?.workspaceId === projectId) return;
    const last = conversations.find((c) => c.workspaceId === projectId), chatOpen = get().chatOpen;
    if (last) void get().select(last.id).then(() => set({ chatOpen }));
    else set({ activeId: null, messages: [], activeRunId: null, quote: null });
  },
  /** Drops a deleted chat from the screen. */
  forget(id) {
    set({ conversations: get().conversations.filter((c) => c.id !== id) });
    if (get().activeId === id) set({ activeId: null, messages: [], activeRunId: null, quote: null });
  },
  async removeChat(id) { await api.del(`/api/conversations/${id}`); get().forget(id); },
  /** A blank chat: nothing is saved until its first message. */
  newChat() { set({ activeId: null, messages: [], activeRunId: null, quote: null, focusMessageId: null, chatOpen: true }); },
  async send(content, agent, harness) {
    const { contextRefs, openNote, contextMode, studioDocId, studioSelection, studioScope, studioMode } = get();
    const studio = studioDocId ? { docId: studioDocId, selection: studioSelection, scope: studioScope, mode: studioMode } : undefined;
    try {
      let id = get().activeId;
      if (!id) { // the first message makes the chat, in the project it is written in
        const conv = await client.createConversation({ agent, title: "New chat", workspaceId: currentProject(get()) });
        id = conv.id;
        set({ conversations: [conv, ...get().conversations.filter((c) => c.id !== conv.id)], activeId: id, messages: [] });
      }
      const r = await client.sendMessage(id, { content, agent, studio, editNoteId: openNote?.id, engine: agent === "claudexor" && harness ? { harness } : undefined, contextRefs: contextRefs.length ? contextRefs : undefined, contextMode: contextRefs.length || contextMode !== "selected" ? contextMode : undefined });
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
