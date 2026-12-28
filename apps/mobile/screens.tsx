import type { PosClient } from "@pos/api-client";
import type { CalendarEvent, InboxItem, SearchHit, Task, Workspace } from "@pos/contracts";
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from "expo-audio";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { enqueue, flush, pendingCount } from "./queue";

export const s = StyleSheet.create({
  pad: { padding: 16 }, h1: { fontSize: 24, fontWeight: "700", paddingHorizontal: 16, paddingTop: 8 }, h2: { fontSize: 15, fontWeight: "600", marginTop: 14, marginBottom: 4 },
  mut: { color: "#86868b", fontSize: 12 }, input: { borderWidth: 1, borderColor: "#e3e3e8", borderRadius: 10, padding: 10, fontSize: 16, marginBottom: 8 },
  btn: { backgroundColor: "#5b5bd6", borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14, alignItems: "center" }, btnG: { borderWidth: 1, borderColor: "#e3e3e8", borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14, alignItems: "center" },
  btnT: { color: "#fff", fontWeight: "600" }, row: { flexDirection: "row", gap: 8, marginBottom: 8, flexWrap: "wrap" }, item: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: "#ccc" },
  rec: { backgroundColor: "#d1453b" }, warn: { color: "#b7791f", fontSize: 12, marginBottom: 6 },
});

export function InboxScreen({ client, online }: { client: PosClient; online: boolean }) {
  const [text, setText] = useState(""); const [items, setItems] = useState<InboxItem[]>([]); const [queued, setQueued] = useState(0);
  const [recording, setRecording] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const load = useCallback(async () => {
    setQueued(await pendingCount());
    try { if (await flush(client)) setQueued(await pendingCount()); setItems(await client.request<InboxItem[]>("GET", "/api/inbox")); } catch { /* offline: queue stays */ }
  }, [client]);
  useEffect(() => { void load(); }, [load, online]);

  const addText = async () => { const t = text.trim(); if (!t) return; setText(""); await enqueue({ kind: "text", text: t }); await load(); };
  const addFile = async (uri: string, name: string, mime: string) => { await enqueue({ kind: "file", uri, name, mime }); setMsg(`Queued ${name}`); await load(); };
  const photo = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images", "videos"], quality: 0.8 });
    if (!r.canceled) { const a = r.assets[0]!; await addFile(a.uri, a.fileName ?? `photo-${Date.now()}.jpg`, a.mimeType ?? "image/jpeg"); }
  };
  const camera = async () => {
    const p = await ImagePicker.requestCameraPermissionsAsync(); if (!p.granted) return setMsg("Camera permission denied");
    const r = await ImagePicker.launchCameraAsync({ quality: 0.8 });
    if (!r.canceled) { const a = r.assets[0]!; await addFile(a.uri, a.fileName ?? `camera-${Date.now()}.jpg`, a.mimeType ?? "image/jpeg"); }
  };
  const doc = async () => { const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true }); if (!r.canceled) { const a = r.assets[0]!; await addFile(a.uri, a.name, a.mimeType ?? "application/octet-stream"); } };
  const toggleRec = async () => {
    try {
      if (!recording) {
        const perm = await requestRecordingPermissionsAsync(); if (!perm.granted) return setMsg("Microphone permission denied");
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await recorder.prepareToRecordAsync(); recorder.record(); setRecording(true);
      } else {
        await recorder.stop(); setRecording(false);
        if (recorder.uri) await addFile(recorder.uri, `voice-${Date.now()}.m4a`, "audio/mp4");
      }
    } catch (e: any) { setRecording(false); setMsg("Recording failed: " + (e?.message ?? e)); }
  };

  return (
    <ScrollView refreshControl={<RefreshControl refreshing={false} onRefresh={load} />} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      {queued > 0 && <Text style={s.warn}>{queued} item(s) saved on this phone, waiting to sync{online ? "…" : " (offline)"}</Text>}
      {msg && <Text style={s.mut}>{msg}</Text>}
      <TextInput style={[s.input, { minHeight: 80 }]} multiline value={text} onChangeText={setText} placeholder="Capture anything…" />
      <View style={s.row}>
        <Pressable style={s.btn} onPress={addText}><Text style={s.btnT}>Save</Text></Pressable>
        <Pressable style={[s.btn, recording && s.rec]} onPress={toggleRec}><Text style={s.btnT}>{recording ? "■ Stop" : "Voice"}</Text></Pressable>
        <Pressable style={s.btnG} onPress={photo}><Text>Photo</Text></Pressable>
        <Pressable style={s.btnG} onPress={camera}><Text>Camera</Text></Pressable>
        <Pressable style={s.btnG} onPress={doc}><Text>File</Text></Pressable>
      </View>
      <Text style={s.h2}>Inbox · {items.length}</Text>
      {items.map((i) => (
        <View key={i.id} style={s.item}>
          <Text style={s.mut}>{i.kind} · {i.source} · {new Date(i.createdAt).toLocaleString()}</Text>
          <Text numberOfLines={4}>{i.content}</Text>
          <View style={s.row}>
            {(["note", "idea", "task"] as const).map((to) => (
              <Pressable key={to} onPress={async () => { await client.request("POST", `/api/inbox/${i.id}/convert`, { to }); await load(); }}><Text style={{ color: "#5b5bd6" }}>→ {to}</Text></Pressable>
            ))}
            <Pressable onPress={async () => { await client.request("PATCH", `/api/inbox/${i.id}`, { status: "archived" }); await load(); }}><Text style={s.mut}>archive</Text></Pressable>
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

export function TodayScreen({ client }: { client: PosClient }) {
  const [d, setD] = useState<{ overdue: Task[]; today: Task[]; events: CalendarEvent[]; inboxNew: number } | null>(null);
  const [title, setTitle] = useState("");
  const load = useCallback(async () => {
    const a = new Date(); a.setHours(0, 0, 0, 0);
    try { setD(await client.request("GET", `/api/today?from=${a.getTime()}&to=${a.getTime() + 86_400_000}`)); } catch { /* offline */ }
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  const toggle = async (t: Task) => { try { await client.request("PATCH", `/api/tasks/${t.id}`, { status: t.status === "done" ? "todo" : "done" }); } catch (e: any) { alert(e.message); } await load(); };
  const add = async () => { const t = title.trim(); if (!t) return; setTitle(""); const a = new Date(); a.setHours(12, 0, 0, 0); await client.request("POST", "/api/tasks", { title: t, dueAt: a.getTime() }); await load(); };
  const Row = ({ t }: { t: Task }) => <Pressable onPress={() => toggle(t)} style={s.item}><Text style={t.status === "done" ? { textDecorationLine: "line-through", color: "#999" } : undefined}>{t.status === "done" ? "☑" : "☐"} {t.title}</Text></Pressable>;
  return (
    <ScrollView refreshControl={<RefreshControl refreshing={false} onRefresh={load} />} contentContainerStyle={s.pad}>
      <View style={s.row}><TextInput style={[s.input, { flex: 1, marginBottom: 0 }]} value={title} onChangeText={setTitle} placeholder="Add task for today" onSubmitEditing={add} /><Pressable style={s.btn} onPress={add}><Text style={s.btnT}>Add</Text></Pressable></View>
      {!!d?.inboxNew && <Text style={s.mut}>{d.inboxNew} unprocessed in Inbox</Text>}
      {!!d?.overdue.length && <><Text style={[s.h2, { color: "#d1453b" }]}>Overdue</Text>{d.overdue.map((t) => <Row key={t.id} t={t} />)}</>}
      <Text style={s.h2}>Tasks</Text>{d?.today.length ? d.today.map((t) => <Row key={t.id} t={t} />) : <Text style={s.mut}>Nothing planned.</Text>}
      <Text style={s.h2}>Events</Text>{d?.events.length ? d.events.map((e) => <Text key={e.id} style={s.item}>{new Date(e.startsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}  {e.title}</Text>) : <Text style={s.mut}>No events.</Text>}
    </ScrollView>
  );
}

export function SearchScreen({ client }: { client: PosClient }) {
  const [q, setQ] = useState(""); const [hits, setHits] = useState<SearchHit[]>([]);
  useEffect(() => { if (!q.trim()) return setHits([]); const t = setTimeout(() => client.request<SearchHit[]>("GET", `/api/search?q=${encodeURIComponent(q)}`).then(setHits).catch(() => {}), 200); return () => clearTimeout(t); }, [q, client]);
  return (
    <View style={s.pad}>
      <TextInput style={s.input} value={q} onChangeText={setQ} placeholder="Search notes, inbox, tasks, chats…" autoCapitalize="none" />
      <FlatList data={hits} keyExtractor={(h) => h.type + h.id} renderItem={({ item }) => <View style={s.item}><Text style={s.mut}>{item.type}</Text><Text style={{ fontWeight: "600" }}>{item.title}</Text><Text style={s.mut}>{item.snippet.replace(/[\[\]]/g, "")}</Text></View>} />
    </View>
  );
}

export function WorkspacesScreen({ client }: { client: PosClient }) {
  const [ws, setWs] = useState<Workspace[]>([]); const [week, setWeek] = useState<{ fits: Task[]; usedMin: number; budgetMin: number } | null>(null);
  const load = useCallback(async () => { try { setWs(await client.request("GET", "/api/workspaces")); setWeek(await client.request("GET", "/api/plan/week?budgetMin=600")); } catch { /* offline */ } }, [client]);
  useEffect(() => { void load(); }, [load]);
  return (
    <ScrollView refreshControl={<RefreshControl refreshing={false} onRefresh={load} />} contentContainerStyle={s.pad}>
      <Text style={s.h2}>Workspaces</Text>
      {ws.filter((w) => !w.archived).map((w) => <View key={w.id} style={s.item}><Text style={{ fontWeight: "600" }}>{w.title}  <Text style={s.mut}>{w.status}{w.directoryPath ? "" : ""}</Text></Text><Text style={s.mut} numberOfLines={2}>{w.description}</Text></View>)}
      {week && <><Text style={s.h2}>This week ({week.usedMin}/{week.budgetMin} min planned)</Text>{week.fits.map((t) => <Text key={t.id} style={s.item}>{t.title}</Text>)}</>}
    </ScrollView>
  );
}
