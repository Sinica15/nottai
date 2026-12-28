import { Check, Download, FolderOpen, HardDrive, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api } from "../api";
import { components, formatBytes, inTauri, worker, type ComponentItem, type ComponentsOverview, type WorkerStatus } from "../lib/native";
import { useStore } from "../store";
import { Confirm, Select, type Opt } from "../ui";

const GROUPS: Record<string, string> = { transcribe: "Расшифровка аудио и видео", images: "Картинки: обложки проектов", video: "Скачивание видео по ссылке" };
const FAMILIES: Record<string, { title: string; description: string }> = {
  sd: { title: "Модель картинок", description: "Нужны движок выше и одна модель. Картинка 512×512 рисуется локально на этом компьютере, в интернет ничего не уходит. Используется самая лёгкая из установленных, если в обложке не выбрано другое." },
  whisper: { title: "Whisper · распознавание речи", description: "Чем больше модель, тем точнее текст и медленнее работа. Для расшифровки нужен ещё ffmpeg. Используется самая большая из установленных." },
};

/** Settings: for now one page, Components — optional downloads that unlock local features. */
export function SettingsPage() {
  return (
    <div className="settings">
      <div className="row stabs"><button>Компоненты</button></div>
      <div className="detail"><ComponentsPanel /></div>
    </div>
  );
}

const WORKER_STATE: Record<string, string> = {
  off: "Выключено", starting: "Запускается…", stopped: "Остановлено", idle: "Работает, ждёт задачи",
  waiting_components: "Включено, но нужны ffmpeg и модель Whisper (ниже)", error: "Нет связи с сервером",
};

/** Turns on transcription of Inbox attachments inside this app (it takes jobs from the server queue). */
function WorkerCard() {
  const baseUrl = useStore((s) => s.baseUrl);
  const [st, setSt] = useState<WorkerStatus | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  useEffect(() => {
    const tick = () => void worker.status().then(setSt).catch((e) => setErr(String(e)));
    tick(); const t = setInterval(tick, 3000); return () => clearInterval(t);
  }, []);
  const toggle = async () => {
    setBusy(true); setErr("");
    try {
      if (st?.enabled) { const id = await worker.disable(); if (id) await api.post(`/api/runner-tokens/${id}/revoke`, {}).catch(() => {}); }
      else { const t = await api.post<{ id: string; token: string }>("/api/runner-tokens", { name: "desktop-app" }); await worker.enable(baseUrl, t.token, t.id); }
      setSt(await worker.status());
    } catch (e) { setErr(String(e)); }
    setBusy(false);
  };
  return (
    <div className="cbox">
      <b>Расшифровывать вложения в этом приложении</b>
      <div className="row wrap">
        <span className="tag">{st ? WORKER_STATE[st.state] ?? st.state : "…"}</span>
        {st && st.processed > 0 && <span className="muted">расшифровано: {st.processed}</span>}
        <div className="grow" />
        <button className={st?.enabled ? "ghost" : ""} disabled={busy || !st} onClick={() => void toggle()}>{st?.enabled ? "Выключить" : "Включить"}</button>
      </div>
      <span className="muted">Аудио и видео из Inbox скачиваются на этот компьютер, расшифровываются здесь и текст возвращается на сервер. Работает, пока приложение запущено. Для этого приложение получает собственный отзываемый токен, пароль от сервера в него не передаётся.</span>
      {st?.last_error && <span className="muted">Последняя ошибка: {st.last_error}</span>}
      {err && <p className="error" onClick={() => setErr("")}>{err}</p>}
    </div>
  );
}

function ComponentsPanel() {
  const [ov, setOv] = useState<ComponentsOverview | null>(null);
  const [progress, setProgress] = useState<Record<string, { downloaded: number; total: number }>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [doomed, setDoomed] = useState<ComponentItem | null>(null);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [dir, setDir] = useState<string | null>(null), [dirError, setDirError] = useState("");
  const reload = useCallback(() => components.overview().then(setOv).catch((e) => setDirError(String(e))), []);
  useEffect(() => {
    if (!inTauri()) return;
    void reload();
    const un = components.onProgress((p) => setProgress((s) => ({ ...s, [p.id]: p })));
    return () => { void un.then((f) => f()); };
  }, [reload]);

  if (!inTauri()) return <div><h2>Компоненты</h2><p className="muted">Модули ставятся в десктоп-приложении (Tauri). В браузере эта страница недоступна.</p></div>;
  if (!ov) return <p className="muted">{dirError || "Загрузка…"}</p>;

  const install = async (c: ComponentItem) => {
    setErrors((e) => ({ ...e, [c.id]: "" })); setProgress((s) => ({ ...s, [c.id]: { downloaded: 0, total: c.download_bytes } }));
    try { await components.install(c.id); } catch (e) { setErrors((s) => ({ ...s, [c.id]: String(e) })); }
    setProgress((s) => { const { [c.id]: _, ...rest } = s; return rest; });
    void reload();
  };
  const groups = [...new Set(ov.items.map((i) => i.group))];
  const card = (key: string, { c, title, description, note, picker }: { c: ComponentItem; title: string; description: string; note?: string; picker?: ReactNode }) => {
    const p = progress[c.id];
    return (
      <div key={key} className="cbox">
        <b>{title}</b>
        <div className="row wrap">
          {picker}
          <span className="tag">{c.installed ? `установлено · ${formatBytes(c.installed_bytes)}` : c.available ? `скачать ${formatBytes(c.download_bytes)}` : "недоступно"}</span>
          <div className="grow" />
          {p ? <button className="ghost" onClick={() => void components.cancel(c.id)}><X /> Отмена</button>
            : c.installed ? <button className="ghost danger" onClick={() => setDoomed(c)}><Trash2 /> Удалить</button>
            : <button disabled={!c.available} onClick={() => void install(c)}><Download /> Установить</button>}
        </div>
        <span className="muted">{description}</span>
        {!c.available && note && <span className="muted">{note}</span>}
        {p && <><progress value={p.downloaded} max={p.total || 1} style={{ width: "100%" }} /><span className="muted">{formatBytes(p.downloaded)} из {formatBytes(p.total)}</span></>}
        {errors[c.id] && <p className="error" onClick={() => setErrors((s) => ({ ...s, [c.id]: "" }))}>{errors[c.id]}</p>}
      </div>
    );
  };
  /** One card for a family of variants (Whisper sizes): pick which one to install or remove. */
  const familyCard = (family: string, items: ComponentItem[]) => {
    const current = items.find((i) => i.id === pick[family]) ?? items.find((i) => i.installed) ?? items.find((i) => i.variant === "base") ?? items[0]!;
    const opts: Opt<string>[] = items.map((i) => ({ value: i.id, label: `${i.variant} · ${formatBytes(i.installed ? i.installed_bytes : i.download_bytes)}`, icon: i.installed ? <Check /> : <Download />, tone: i.installed ? "mint" : undefined }));
    const info = FAMILIES[family] ?? { title: family, description: "" };
    return card(family, { c: current, title: info.title, description: info.description,
      picker: <Select value={current.id} options={opts} title="Вариант" onChange={(v) => setPick((s) => ({ ...s, [family]: v }))} /> });
  };
  return (
    <div>
      <h2>Компоненты</h2>
      <p className="muted">Модули скачиваются в папку приложения, проверяются по контрольной сумме и не требуют прав администратора. Без них остальное приложение работает как обычно.</p>
      <div className="cbox" style={{ marginBottom: 12 }}>
        <div className="row wrap">
          <HardDrive />
          <b>Занято: {formatBytes(ov.total_bytes)}</b>
          <span className="muted">свободно на диске: {formatBytes(ov.free_bytes)}</span>
          <div className="grow" />
          <button className="ghost" onClick={() => void components.reveal()}><FolderOpen /> Показать папку</button>
        </div>
        <div className="muted" style={{ overflowWrap: "anywhere" }}>{ov.dir}</div>
        <div className="row wrap">
          <input className="grow" value={dir ?? ""} placeholder="Новая папка (абсолютный путь), например /Volumes/Disk/components" onChange={(e) => setDir(e.target.value)} />
          <button className="ghost" disabled={!dir?.trim()} onClick={async () => { try { await components.setDir(dir!.trim()); setDir(null); setDirError(""); void reload(); } catch (e) { setDirError(String(e)); } }}>Перенести сюда</button>
          <button className="ghost" onClick={async () => { try { await components.setDir(""); setDir(null); setDirError(""); void reload(); } catch (e) { setDirError(String(e)); } }}>По умолчанию</button>
        </div>
        {dirError && <p className="error" onClick={() => setDirError("")}>{dirError}</p>}
      </div>
      {groups.map((g) => {
        const inGroup = ov.items.filter((i) => i.group === g);
        const families = [...new Set(inGroup.filter((i) => i.family).map((i) => i.family!))];
        return (
          <section key={g}>
            <h3>{GROUPS[g] ?? g}</h3>
            {g === "transcribe" && <WorkerCard />}
            {inGroup.filter((i) => !i.family).map((c) => card(c.id, { c, title: c.name, description: c.description, note: c.note }))}
            {families.map((f) => familyCard(f, inGroup.filter((i) => i.family === f)))}
          </section>
        );
      })}
      {doomed && <Confirm title={`Удалить «${doomed.name}»?`} text={`Освободится ${formatBytes(doomed.installed_bytes)}. Скачать снова можно в любой момент.`} onCancel={() => setDoomed(null)}
        onYes={async () => { const c = doomed; setDoomed(null); try { await components.remove(c.id); } catch (e) { setErrors((s) => ({ ...s, [c.id]: String(e) })); } void reload(); }} />}
    </div>
  );
}
