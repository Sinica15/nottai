// Rule-based (no LLM, no network) guess of a category + tags for inbox items. Never changes content/status.
// usage: pnpm categorize:inbox [--apply] [--dump <file>]     (needs API_TOKEN; default is a dry run with stats)
import { PosClient } from "@pos/api-client";
import { writeFileSync } from "node:fs";
const apply = process.argv.includes("--apply");
const dumpAt = process.argv.indexOf("--dump"); const dump = dumpAt > 0 ? process.argv[dumpAt + 1] : undefined;
const pos = new PosClient({ baseUrl: process.env.SERVER_URL ?? "http://localhost:8787", token: process.env.API_TOKEN ?? "" });

type Rule = { cat: string; tags?: string[]; domains?: RegExp; text?: RegExp };
// first matching rule wins for the category; every matching rule contributes its tags
const RULES: Rule[] = [
  { cat: "секреты", tags: ["sensitive"], text: /(\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b|(?:\b[A-Z0-9]{4,8}-){2,}[A-Z0-9]{3,8}\b|\bkeys?\b.*\b[A-Z0-9]{10}\b|\bБИК\b|\bУНП\b|номер банковского счета|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|confirmation code|seed|сид[- ]?фраз|мнемоник|private key|секретн\w+ ключ|парол[ья]\b|passw|token|api[_ -]?key|login:|логин:)/i },
  { cat: "18+", tags: ["nsfw"], domains: /pornhub|xvideos|xhamster|onlyfans|porn/i },
  { cat: "музыка", tags: ["аудио"], domains: /spotify|shazam|music\.yandex|soundcloud|music\.apple|deezer|genius\.com|bandcamp/i, text: /\b(трек|альбом|плейлист|ost|саундтрек|песн[яи])\b/i },
  { cat: "видео", tags: ["видео"], domains: /youtu\.?be|vimeo|twitch|rutube|vk\.com\/video/i },
  { cat: "соцсети", tags: ["рилсы"], domains: /instagram|tiktok|twitter\.com|x\.com|facebook|reddit|pinterest|threads\.net/i },
  { cat: "кино", tags: ["фильмы"], domains: /rezka|kinopoisk|imdb|letterboxd|hdrezka|lordfilm|filmix/i, text: /\b(фильм|сериал|кино|аниме|мульт)\w*/i },
  { cat: "код", tags: ["dev"], domains: /github|gitlab|stackoverflow|npmjs|pypi|codepen|replit|huggingface|habr|dev\.to|medium\.com|expo\.dev|developer\.|docs\./i, text: /\b(код|скрипт|api|баг|git|docker|python|javascript|typescript|react|linux|ubuntu|bash|sql|нейросет\w*|gpt|llm)\b/i },
  { cat: "приложения", tags: ["софт"], domains: /play\.google\.com|apps\.apple\.com|apkpure|f-droid|4pda|trashbox|softonic|rustore/i, text: /\b(приложени\w+|программ\w+|софт|apk|плагин|расширени\w+|extension)\b/i },
  { cat: "игры и моды", tags: ["игры"], domains: /steam|curseforge|modrinth|nexusmods|epicgames|gog\.com|minecraft/i, text: /\b(игр[аыу]|мод[ыа]?|майнкрафт|minecraft|сборка|шейдер\w*)\b/i },
  { cat: "3d и дизайн", tags: ["3d"], domains: /thingiverse|printables|sketchfab|blender|cgtrader|figma|behance|dribbble|artstation|cults3d|myminifactory/i, text: /\b(3d|blender|stl|рендер|шрифт|фотошоп|photoshop|лут|lut|davinci|монтаж|цветокор\w*)\b/i },
  { cat: "покупки", tags: ["покупки"], domains: /olx|allegro|amazon|aliexpress|ebay|ozon|wildberries|wb\.ru|temu|vinted|kleinanzeigen|avito|onliner|kufar|ceneo|x-kom|mediaexpert/i, text: /\b(купить|заказать|цена|скидк\w+|\d+\s?(zł|pln|usd|eur|€|\$|руб)|размер)\b/i },
  { cat: "места", tags: ["карты"], domains: /maps\.app\.goo\.gl|google\.com\/maps|goo\.gl\/maps|maps\.google|2gis|yandex\.\w+\/maps|waze|booking|airbnb|tripadvisor/i, text: /\b(адрес|ресторан|кафе|бар|отель|хостел|поездк\w+|маршрут|билет\w*)\b/i },
  { cat: "файлы и облако", tags: ["облако"], domains: /yadi\.sk|disk\.yandex|drive\.google|docs\.google|dropbox|mega\.nz|mega\.io|wetransfer|photos\.app\.goo\.gl|photos\.google|icloud|mediafire|cloud\.mail/i },
  { cat: "торренты", tags: ["торрент"], domains: /rutracker|nnmclub|rutor|kinozal|thepiratebay|1337x/i, text: /\b(торрент|magnet:)/i },
  { cat: "статьи", tags: ["чтение"], domains: /telegra\.ph|teletype\.in|wikipedia|vc\.ru|dtf\.ru|lifehacker|pikabu|journal|blog|notion\.site|substack|news|\.page\.link/i },
  { cat: "учёба", tags: ["учёба"], domains: /coursera|udemy|stepik|khanacademy|duolingo|skillshare|edx\.org|quizlet/i, text: /\b(урок|курс\w*|лекци\w+|учить|выучить|экзамен|универ\w*|диплом|конспект)\b/i },
  { cat: "здоровье", tags: ["здоровье"], text: /\b(врач|анализ\w*|таблетк\w+|лекарств\w+|болит|давлен\w+|тренировк\w+|зал\b|витамин\w*|диета|сон)\b/i },
  { cat: "финансы", tags: ["деньги"], text: /\b(деньги|счёт|счет|банк|карта|кредит|оплат\w+|перевод|налог\w*|долг|зарплат\w+|crypto|крипт\w+|btc|usdt|eth)\b/i },
  { cat: "задачи", tags: ["todo"], text: /^\s*(надо|нужно|не забыть|todo|сделать|купить|позвонить|написать|записаться|узнать|проверить|найти|отправить|забрать|оплатить)\b/im },
  { cat: "идеи", tags: ["идея"], text: /\b(идея|придумал|а что если|концепт|задумка|стартап)\b/i },
];
const EXT: Record<string, [string, string]> = { jpg: ["картинки", "фото"], jpeg: ["картинки", "фото"], png: ["картинки", "скриншот"], gif: ["картинки", "гиф"], pdf: ["документы", "pdf"], docx: ["документы", "docx"], xlsx: ["документы", "таблица"], txt: ["документы", "текст"], md: ["документы", "текст"], csv: ["документы", "таблица"], json: ["документы", "данные"], ogg: ["голосовые", "аудио"], mp3: ["музыка", "аудио"], m4a: ["голосовые", "аудио"], wav: ["аудио", "звук"] };

const items = (await pos.request<any[]>("GET", "/api/inbox?status=new"));
const stats: Record<string, number> = {}; const none: string[] = []; const plan: { id: string; tags: string[] }[] = [];
for (const it of items) {
  const c: string = it.content ?? "";
  const doms = [...c.matchAll(/https?:\/\/([^\s)\]]+)/g)].map((m) => m[1].toLowerCase()).join(" ");
  let cat: string | undefined; const tags = new Set<string>();
  for (const r of RULES) {
    const hit = (r.domains && r.domains.test(doms)) || (r.text && r.text.test(c));
    if (!hit) continue;
    if (!cat) cat = r.cat;
    r.tags?.forEach((t) => tags.add(t));
  }
  if (!cat) {
    const body = c.replace(/↪ Переслано из: [^\r\n]+/g, "").trim();
    const skipped = /\[файл не импортирован: ([^\],]+)/.exec(c)?.[1]; const skExt = (skipped?.split(".").pop() ?? "").toLowerCase();
    if (/видео не импортировано/.test(c)) { cat = "видео"; tags.add("видео"); tags.add("не импортировано"); }
    else if (skipped) { cat = /^(zip|rar|7z|apk|apks|exe|jar|torrent)$/.test(skExt) ? "архивы и софт" : /^(cube|xmp|lut|drp|drt|psd|dng|cr2|arw)$/.test(skExt) ? "3d и дизайн" : /^(mov|mp4)$/.test(skExt) ? "видео" : "файлы"; tags.add("не импортировано"); tags.add(skExt || "файл"); }
    else if (/^Sticker/.test(body)) { cat = "стикеры"; tags.add("стикер"); }
    else if (/^(\[?[\w.+-]+@[\w.-]+\]?(\(mailto:[^)]*\))?\s*)+$/.test(body)) { cat = "контакты"; tags.add("email"); }
    else if (/\b(laowa|sirui|fujinon|canon|nikon|sony|fuji|объектив|камер[аы]|aparat|obiektyw|lightroom|dehancer|пресет\w*)\b/i.test(c)) { cat = "фото и видео"; tags.add("камера"); }
    else if (/\.pdf\b/i.test(c)) { cat = "документы"; tags.add("pdf"); }
    else if (/\.(jpe?g|png)\b/i.test(c)) { cat = "картинки"; tags.add("фото"); }
    else if (/^\d[\d\s+().-]{5,}$/.test(body)) { cat = "числа и коды"; tags.add("номер"); }
  }
  if (!cat) {
    const ext = (/\(?([\w.-]+)\.(\w{2,4})\)?\s*$/.exec(c.split("\n").pop() ?? "")?.[2] ?? "").toLowerCase();
    if (it.attachmentId && EXT[ext]) { cat = EXT[ext][0]; tags.add(EXT[ext][1]); }
    else if (it.kind === "url" || /https?:\/\//.test(c)) { cat = "ссылки"; tags.add("ссылка"); }
    else if (c.length > 300) { cat = "заметки"; tags.add("длинное"); }
    else if (c.replace(/\W/g, "").length < 25) { cat = "обрывки"; tags.add("короткое"); }
  }
  if (/[ąćęłńóśźż]/i.test(c) && /\b(jest|nie|się|czy|dla|oraz|proszę)\b/i.test(c)) tags.add("pl");
  const fwd = c.match(/Переслано из: ([^\r\n]+)/)?.[1]?.trim(); if (fwd) { tags.add("пересылка"); tags.add(`канал: ${fwd}`.slice(0, 55)); }
  if (!cat) { cat = "без категории"; none.push(c.replace(/\s+/g, " ").slice(0, 90)); }
  stats[cat] = (stats[cat] ?? 0) + 1;
  plan.push({ id: it.id, tags: [`кат: ${cat}`, ...tags] });
}
console.log(Object.entries(stats).sort((a, b) => b[1] - a[1]));
if (dump) writeFileSync(dump, none.join("\n"));
if (apply) { let n = 0; for (const p of plan) { const cur = items.find((i) => i.id === p.id)?.tags ?? []; await pos.request("PUT", "/api/tags", { entityType: "inbox", entityId: p.id, tags: [...new Set([...cur, ...p.tags])] }); n++; } console.log("tagged", n); }
else console.log("DRY RUN (nothing written)");
