import { PosClient, applyServerEvent } from "@pos/api-client";
import type { AgentId, Conversation, Message } from "@pos/contracts";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, SafeAreaView, StatusBar as RNStatusBar, StyleSheet, Text, TextInput, View,
} from "react-native";


export function Chats({ cfg, onReset }: { cfg: { baseUrl: string; token: string }; onReset: () => void }) {
  const client = useMemo(() => new PosClient(cfg), [cfg]);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [active, setActive] = useState<Conversation | null>(null);
  const [connected, setConnected] = useState(false);
  const [online, setOnline] = useState<string[]>([]);
  const activeId = useRef<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [agent, setAgent] = useState<AgentId>("claude-code");
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setConvs(await client.listConversations());
      setOnline((await client.listRunners()).filter((r) => r.online).flatMap((r) => r.agents));
      if (activeId.current) {
        const m = await client.listMessages(activeId.current);
        setMessages(m); setRunId(m.find((x) => x.status === "streaming")?.runId ?? null);
      }
      setErr(null);
    } catch (e: any) { setErr(String(e.message ?? e)); }
  }, [client]);

  useEffect(() => {
    const stop = client.subscribe((ev) => {
      if (ev.type === "conversation.updated") setConvs((c) => [ev.conversation, ...c.filter((x) => x.id !== ev.conversation.id)]);
      if (ev.type === "run.updated" && ev.run.conversationId === activeId.current) setRunId(["queued", "running"].includes(ev.run.status) ? ev.run.id : null);
      if (activeId.current) setMessages((m) => applyServerEvent(m, activeId.current!, ev));
    }, (c) => { setConnected(c); if (c) void load(); });
    const t = setInterval(() => client.listRunners().then((r) => setOnline(r.filter((x) => x.online).flatMap((x) => x.agents))).catch(() => {}), 5000);
    return () => { stop(); clearInterval(t); };
  }, [client, load]);

  const open = async (c: Conversation) => {
    activeId.current = c.id; setActive(c); setMessages([]);
    const m = await client.listMessages(c.id); setMessages(m);
    setRunId(m.find((x) => x.status === "streaming")?.runId ?? null);
  };
  const send = async () => {
    const t = text.trim(); if (!t || !active || runId) return; setText("");
    try { const r = await client.sendMessage(active.id, { content: t, agent }); setRunId(r.run.id); } catch (e: any) { setErr(String(e.message ?? e)); }
  };

  const banner = (
    <Text style={[s.mut, { paddingHorizontal: 16, paddingVertical: 4 }]}>
      {connected ? "● server" : "○ server offline"}  {online.length ? `● runner (${[...new Set(online)].join(", ")})` : "○ no runner online"}
    </Text>
  );

  if (!active) {
    return (
      <SafeAreaView style={s.screen}><StatusBar style="auto" />
        <View style={s.row}><Text style={s.h1}>Chats</Text><Pressable onPress={onReset}><Text style={s.mut}>Disconnect</Text></Pressable></View>
        {banner}{err && <Text style={s.err}>{err}</Text>}
        <Pressable style={[s.btn, { margin: 16 }]} onPress={async () => open(await client.createConversation({ agent, title: "New chat" }))}><Text style={s.btnT}>＋ New chat</Text></Pressable>
        <FlatList data={convs} keyExtractor={(c) => c.id} renderItem={({ item }) => (
          <Pressable style={s.item} onPress={() => open(item)}><Text style={s.itemT}>{item.title}</Text><Text style={s.mut}>{new Date(item.updatedAt).toLocaleString()}</Text></Pressable>
        )} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.screen}><StatusBar style="auto" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={s.row}><Pressable onPress={() => { activeId.current = null; setActive(null); load(); }}><Text style={s.link}>‹ Chats</Text></Pressable>
          <Pressable onPress={() => setAgent(agent === "claude-code" ? "mock" : "claude-code")}><Text style={s.link}>{agent === "mock" ? "Mock (not an AI)" : "Claude Code"}</Text></Pressable></View>
        {banner}
        <FlatList data={messages} keyExtractor={(m) => m.id} contentContainerStyle={{ padding: 16 }} renderItem={({ item: m }) => (
          <Pressable onLongPress={() => m.role === "assistant" && m.content && Alert.alert("Add to Canvas", "Add this reply as a quote card?", [{ text: "Cancel", style: "cancel" }, { text: "Add", onPress: async () => {
            try {
              const list = await client.request<{ id: string }[]>("GET", "/api/canvases");
              const cid = list[0]?.id ?? (await client.request<{ id: string }>("POST", "/api/canvases", { title: "Canvas" })).id;
              await client.request("POST", `/api/canvases/${cid}/quotes`, { messageId: m.id, start: 0, end: m.content.length, x: 40, y: 40 });
            } catch (e: any) { setErr(String(e.message ?? e)); }
          } }])}>
          <View style={[s.msg, m.role === "user" ? s.user : s.asst]}>
            <Text style={s.mut}>{m.role === "user" ? "You" : m.agent}{m.status === "streaming" ? " …" : ""}{m.status === "cancelled" ? " (stopped)" : ""}</Text>
            {m.toolCalls.map((t) => <Text key={t.id} style={s.tool}>{t.status === "running" ? "⏳" : t.isError ? "✗" : "✓"} {t.name}</Text>)}
            <Text style={s.body} selectable>{m.content}</Text>
          </View>
          </Pressable>
        )} />
        {err && <Text style={s.err}>{err}</Text>}
        <View style={s.composer}>
          <TextInput style={[s.input, { flex: 1, marginBottom: 0 }]} value={text} onChangeText={setText} placeholder="Message" multiline />
          {runId ? <Pressable style={s.btn} onPress={() => client.cancelRun(runId)}><Text style={s.btnT}>Stop</Text></Pressable>
            : <Pressable style={s.btn} onPress={send}><Text style={s.btnT}>Send</Text></Pressable>}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { paddingTop: Platform.OS === "android" ? RNStatusBar.currentHeight ?? 24 : 0, flex: 1, backgroundColor: "#fff" }, pad: { padding: 20, gap: 12 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 16 },
  h1: { fontSize: 24, fontWeight: "700" }, mut: { color: "#86868b", fontSize: 12 }, link: { color: "#5b5bd6", fontSize: 16 },
  input: { borderWidth: 1, borderColor: "#e3e3e8", borderRadius: 10, padding: 10, marginBottom: 8, fontSize: 16 },
  btn: { backgroundColor: "#5b5bd6", borderRadius: 10, paddingVertical: 10, paddingHorizontal: 16, alignItems: "center", justifyContent: "center" }, btnT: { color: "#fff", fontWeight: "600" },
  item: { padding: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: "#ccc" }, itemT: { fontSize: 16 },
  msg: { marginBottom: 12, padding: 10, borderRadius: 12 }, user: { backgroundColor: "#f0f0f5", alignSelf: "flex-end", maxWidth: "85%" }, asst: { alignSelf: "flex-start", maxWidth: "95%" },
  body: { fontSize: 16 }, tool: { fontSize: 12, color: "#86868b" }, err: { color: "#d1453b", paddingHorizontal: 16 },
  composer: { flexDirection: "row", gap: 8, padding: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: "#ccc" },
});
