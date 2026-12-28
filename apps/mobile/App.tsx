import { PosClient } from "@pos/api-client";
import * as SecureStore from "expo-secure-store";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useState } from "react";
import { Platform, Pressable, SafeAreaView, StatusBar as RNStatusBar, Text, TextInput, View } from "react-native";
import { Chats } from "./Chats";
import { InboxScreen, SearchScreen, TodayScreen, WorkspacesScreen, s } from "./screens";

// RN SafeAreaView is a no-op on Android; keep content below the status bar (edge-to-edge on new Android).
const androidTop = Platform.OS === "android" ? RNStatusBar.currentHeight ?? 24 : 0;

const KEY = "pos.settings";
type Cfg = { baseUrl: string; token: string };
const TABS = ["Inbox", "Today", "Chats", "Search", "Spaces"] as const;

export default function App() {
  const [cfg, setCfg] = useState<Cfg | null | undefined>(undefined);
  useEffect(() => { SecureStore.getItemAsync(KEY).then((v) => setCfg(v ? JSON.parse(v) : null)); }, []);
  if (cfg === undefined) return null;
  if (!cfg) return <Connect onDone={async (c) => { await SecureStore.setItemAsync(KEY, JSON.stringify(c)); setCfg(c); }} />;
  return <Main cfg={cfg} onReset={async () => { await SecureStore.deleteItemAsync(KEY); setCfg(null); }} />;
}

function Connect({ onDone }: { onDone: (c: Cfg) => void }) {
  const [baseUrl, setUrl] = useState("http://localhost:8787"), [token, setToken] = useState("");
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#fff", paddingTop: androidTop }}><StatusBar style="auto" />
      <View style={s.pad}>
        <Text style={s.h1}>Connect to Personal OS</Text>
        <Text style={s.mut}>iOS simulator: localhost works. Android emulator: http://10.0.2.2:8787. Real phone: use your computer's LAN IP, e.g. http://192.168.1.20:8787</Text>
        <TextInput style={s.input} value={baseUrl} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} placeholder="Server URL" />
        <TextInput style={s.input} value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false} secureTextEntry textContentType="none" autoComplete="off" placeholder="API token" />
        <Pressable style={s.btn} onPress={() => token && onDone({ baseUrl: baseUrl.replace(/\/$/, ""), token })}><Text style={s.btnT}>Connect</Text></Pressable>
      </View>
    </SafeAreaView>
  );
}

function Main({ cfg, onReset }: { cfg: Cfg; onReset: () => void }) {
  const client = useMemo(() => new PosClient(cfg), [cfg]);
  const [tab, setTab] = useState<(typeof TABS)[number]>("Inbox");
  const [online, setOnline] = useState(false);
  useEffect(() => client.subscribe(() => {}, setOnline), [client]);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#fff", paddingTop: androidTop }}>
      <StatusBar style="auto" />
      <View style={{ flex: 1 }}>
        {tab === "Inbox" && <><Text style={s.h1}>Inbox</Text><InboxScreen client={client} online={online} /></>}
        {tab === "Today" && <><Text style={s.h1}>Today</Text><TodayScreen client={client} /></>}
        {tab === "Chats" && <Chats cfg={cfg} onReset={onReset} />}
        {tab === "Search" && <><Text style={s.h1}>Search</Text><SearchScreen client={client} /></>}
        {tab === "Spaces" && <><Text style={s.h1}>Workspaces</Text><WorkspacesScreen client={client} /></>}
      </View>
      <View style={{ flexDirection: "row", borderTopWidth: 0.5, borderColor: "#ccc", paddingBottom: 6 }}>
        {TABS.map((t) => <Pressable key={t} style={{ flex: 1, alignItems: "center", paddingVertical: 10 }} onPress={() => setTab(t)}><Text style={{ color: tab === t ? "#5b5bd6" : "#86868b", fontWeight: tab === t ? "700" : "400" }}>{t}</Text></Pressable>)}
      </View>
      <Text style={[s.mut, { textAlign: "center" }]}>{online ? "● online" : "○ offline — captures are queued on this phone"}</Text>
    </SafeAreaView>
  );
}
