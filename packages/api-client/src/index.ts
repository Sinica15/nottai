import type {
  Conversation, CreateConversationInput, Message, Run, RunnerInfo, SendMessageInput, ServerEvent,
} from "@pos/contracts";

export interface ClientConfig { baseUrl: string; token: string }

/** Works in browsers, Tauri webviews and React Native (fetch + WebSocket only). */
export class PosClient {
  constructor(public cfg: ClientConfig) {}

  /** Generic typed request for any /api path. */
  request<T>(method: string, path: string, body?: unknown): Promise<T> { return this.req<T>(method, path, body); }

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(this.cfg.baseUrl + path, {
      method,
      headers: {
        authorization: `Bearer ${this.cfg.token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  }

  listConversations() { return this.req<Conversation[]>("GET", "/api/conversations"); }
  createConversation(input: CreateConversationInput = {}) { return this.req<Conversation>("POST", "/api/conversations", input); }
  listMessages(id: string) { return this.req<Message[]>("GET", `/api/conversations/${id}/messages`); }
  sendMessage(id: string, input: SendMessageInput) {
    return this.req<{ userMessage: Message; assistantMessage: Message; run: Run }>("POST", `/api/conversations/${id}/messages`, input);
  }
  cancelRun(runId: string) { return this.req<Run>("POST", `/api/runs/${runId}/cancel`); }
  listRunners() { return this.req<RunnerInfo[]>("GET", "/api/runners"); }

  /** Upload a file (photo, voice, document) to the Inbox. `file` is a Blob (web) or {uri,name,type} (React Native). */
  async uploadToInbox(file: unknown, filename: string): Promise<{ id: string }> {
    const fd = new FormData();
    (fd as any).append("file", file as any, filename);
    const res = await fetch(this.cfg.baseUrl + "/api/inbox/upload", { method: "POST", headers: { authorization: `Bearer ${this.cfg.token}` }, body: fd });
    if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as { id: string };
  }
  /** Idempotent capture (dedup by fields.externalId). Used by the offline queue so retries never duplicate. */
  async importItem(fields: Record<string, string>, file?: unknown, filename?: string): Promise<{ status: "created" | "duplicate"; id: string; attachmentId?: string | null }> {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    if (file) (fd as any).append("file", file as any, filename);
    const res = await fetch(this.cfg.baseUrl + "/api/import/item", { method: "POST", headers: { authorization: `Bearer ${this.cfg.token}` }, body: fd });
    if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as { status: "created" | "duplicate"; id: string; attachmentId?: string | null };
  }
  /** Authenticated binary fetch (for <img> etc., which cannot send the bearer header). */
  async fetchBlob(path: string): Promise<Blob> {
    const res = await fetch(this.cfg.baseUrl + path, { headers: { authorization: `Bearer ${this.cfg.token}` } });
    if (!res.ok) throw new Error(`${res.status}`);
    return res.blob();
  }
  async uploadAttachment(file: Blob, filename: string): Promise<{ id: string; filename: string; mime: string; size: number }> {
    const fd = new FormData(); (fd as any).append("file", file as any, filename);
    const res = await fetch(this.cfg.baseUrl + "/api/attachments", { method: "POST", headers: { authorization: `Bearer ${this.cfg.token}` }, body: fd });
    if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json() as Promise<{ id: string; filename: string; mime: string; size: number }>;
  }
  attachmentUrl(id: string) { return `${this.cfg.baseUrl}/api/attachments/${id}`; }

  /** Subscribes with auto-reconnect. `onStatus(true)` fires after (re)connect — callers should refetch then. */
  subscribe(onEvent: (e: ServerEvent) => void, onStatus: (connected: boolean) => void = () => {}) {
    let ws: WebSocket | null = null;
    let stopped = false;
    let retry = 500;
    const connect = () => {
      if (stopped) return;
      ws = new WebSocket(this.cfg.baseUrl.replace(/^http/, "ws") + "/ws");
      ws.onopen = () => ws!.send(JSON.stringify({ type: "auth", token: this.cfg.token }));
      ws.onmessage = (m) => {
        const data = JSON.parse(String(m.data));
        if (data.type === "ready") { retry = 500; onStatus(true); return; }
        onEvent(data as ServerEvent);
      };
      ws.onclose = () => { onStatus(false); if (!stopped) setTimeout(connect, (retry = Math.min(retry * 2, 8000))); };
      ws.onerror = () => ws?.close();
    };
    connect();
    return () => { stopped = true; ws?.close(); };
  }
}

/** Pure reducer: applies a realtime event to the message list of one conversation. Shared by all clients. */
export function applyServerEvent(messages: Message[], conversationId: string, ev: ServerEvent): Message[] {
  switch (ev.type) {
    case "message.created":
      if (ev.message.conversationId !== conversationId || messages.some((m) => m.id === ev.message.id)) return messages;
      return [...messages, ev.message];
    case "message.updated":
      if (ev.message.conversationId !== conversationId) return messages;
      return messages.some((m) => m.id === ev.message.id)
        ? messages.map((m) => (m.id === ev.message.id ? ev.message : m))
        : [...messages, ev.message];
    case "message.delta":
      if (ev.conversationId !== conversationId) return messages;
      return messages.map((m) => (m.id === ev.messageId ? { ...m, content: m.content + ev.text } : m));
    case "tool_call.updated":
      if (ev.conversationId !== conversationId) return messages;
      return messages.map((m) => {
        if (m.id !== ev.toolCall.messageId) return m;
        const has = m.toolCalls.some((t) => t.id === ev.toolCall.id);
        return { ...m, toolCalls: has ? m.toolCalls.map((t) => (t.id === ev.toolCall.id ? ev.toolCall : t)) : [...m.toolCalls, ev.toolCall] };
      });
    default:
      return messages;
  }
}
