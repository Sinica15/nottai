import type { Workspace } from "@pos/contracts";
import { Cloud, ImagePlus, Loader, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, client, refresh } from "../api";
import { useLocalJobs } from "../lib/activity";
import { imagegen, inTauri } from "../lib/native";
import { useStore } from "../store";
import { CoverImg } from "../ui";

/** Cover picture of a project: Claude/Codex (via the engine) writes an image prompt from the project's text,
 *  a small local Stable Diffusion model draws it, the PNG is stored as an attachment. Everything is optional. */
export function WorkspaceCover({ w }: { w: Workspace }) {
  const set = useStore((s) => s.set);
  const [prompt, setPrompt] = useState(w.coverPrompt ?? "");
  const [writing, setWriting] = useState(false), [drawing, setDrawing] = useState<false | "local" | "codex">(false), [secs, setSecs] = useState(0), [error, setError] = useState("");
  const typed = useRef(false);
  useEffect(() => { if (!typed.current) setPrompt(w.coverPrompt ?? ""); }, [w.coverPrompt]);
  useEffect(() => { if (!drawing) return; setSecs(0); const t = setInterval(() => setSecs((s) => s + 1), 1000); return () => clearInterval(t); }, [drawing]);
  const patch = (p: object) => api.patch(`/api/workspaces/${w.id}`, p).then(refresh);

  const suggest = async () => {
    setError(""); setWriting(true);
    try { const r = await api.post<{ prompt: string }>(`/api/workspaces/${w.id}/cover-prompt`, {}); typed.current = true; setPrompt(r.prompt); }
    catch (e) { setError((e as Error).message); } finally { setWriting(false); }
  };
  /** Codex (ChatGPT subscription) draws it on the server side through the engine: slow (about a minute or two) but much better than the small local model. */
  const drawCodex = async () => {
    setError(""); setDrawing("codex");
    try { await api.post(`/api/workspaces/${w.id}/cover-generate`, { prompt: prompt.trim() }); refresh(); }
    catch (e) { setError((e as Error).message); } finally { setDrawing(false); }
  };
  const draw = async () => {
    setError(""); setDrawing("local");
    const done = useLocalJobs.getState().start("image", `Локальная картинка · ${w.title.slice(0, 40)}`);
    try {
      const png = await imagegen.generate(prompt);
      const att = await client.uploadAttachment(new Blob([png as BlobPart], { type: "image/png" }), `cover-${w.id}.png`);
      await patch({ coverId: att.id, coverPrompt: prompt.trim() });
    } catch (e) { setError(typeof e === "string" ? e : (e as Error).message); } finally { done(); setDrawing(false); }
  };

  return (
    <div className="cover">
      {w.coverId && <CoverImg id={w.coverId} alt="Обложка" />}
      <div className="col">
        <textarea value={prompt} placeholder="Промпт для картинки (по-английски). Можно написать самому или попросить Claude придумать по тексту проекта."
          onChange={(e) => { typed.current = true; setPrompt(e.target.value); }} />
        <div className="row wrap">
          <button className="ghost" disabled={writing || !!drawing} onClick={() => void suggest()} title="Claude Code / Codex через Claudexor прочитает название, описание и несекретные заметки проекта">
            {writing ? <Loader /> : <Sparkles />} {writing ? "Думаю…" : "Придумать промпт"}</button>
          {drawing === "local" && <button className="ghost" onClick={() => void imagegen.cancel()}><X /> Отмена ({secs} с)</button>}
          {drawing === "codex" && <button disabled><Loader /> Codex рисует… {secs} с</button>}
          {!drawing && inTauri() && <button disabled={!prompt.trim() || writing} onClick={() => void draw()} title="Маленькая модель на этом компьютере (Настройки → Компоненты)"><ImagePlus /> {w.coverId ? "Заново локально" : "Нарисовать локально"}</button>}
          {!drawing && <button disabled={!prompt.trim() || writing} onClick={() => void drawCodex()} title="Codex через подписку ChatGPT, встроенная генерация. Берёт заметную часть лимита Codex, ~1–2 минуты."><Cloud /> {w.coverId ? "Заново через Codex" : "Нарисовать через Codex"}</button>}
          {w.coverId && !drawing && <button className="ghost danger" onClick={() => void patch({ coverId: null })}><Trash2 /> Убрать</button>}
        </div>
        {error && <p className="error" onClick={() => setError("")}>
          {error}{/не установлен/.test(error) && <> <a className="link" onClick={() => set({ section: "settings" })}>Открыть компоненты</a></>}</p>}
        <span className="muted">Локально: маленькая модель (Настройки → Компоненты → Картинки), в интернет ничего не уходит. Через Codex: качественнее, но уходит промпт и расходуется лимит подписки.</span>
      </div>
    </div>
  );
}
