import { BookMarked, ChevronsDown, ChevronsUp, Circle, CircleCheck, CircleDot, CircleX, Equal, FileText, Lightbulb, Minus, Pause, Play, Signal, SignalHigh, SignalLow, SignalMedium, SignalZero, Sparkles, Telescope } from "lucide-react";
import type { Opt } from "./Select";

/** Shared value sets with their pastel tone and a quiet glyph — one place, so the same value looks the same everywhere. */
export const WS_STATUS: Opt<string>[] = [
  { value: "idea", label: "idea", icon: <Sparkles />, tone: "lilac", hint: "Только мысль" },
  { value: "research", label: "research", icon: <Telescope />, tone: "sky", hint: "Изучаю" },
  { value: "active", label: "active", icon: <Play />, tone: "mint", hint: "В работе" },
  { value: "paused", label: "paused", icon: <Pause />, tone: "amber", hint: "На паузе" },
  { value: "done", label: "done", icon: <CircleCheck />, tone: "slate", hint: "Завершён" },
  { value: "dropped", label: "dropped", icon: <CircleX />, tone: "rose", hint: "Брошен" },
];
export const INTEREST: Opt<number | null>[] = [
  { value: null, label: "не задан", icon: <Minus /> },
  { value: 1, label: "1 · минимальный", icon: <SignalZero />, tone: "slate" },
  { value: 2, label: "2 · низкий", icon: <SignalLow />, tone: "sky" },
  { value: 3, label: "3 · средний", icon: <SignalMedium />, tone: "mint" },
  { value: 4, label: "4 · высокий", icon: <SignalHigh />, tone: "amber" },
  { value: 5, label: "5 · критичный", icon: <Signal />, tone: "rose" },
];
export const TASK_STATUS: Opt<string>[] = [
  { value: "todo", label: "todo", icon: <Circle />, tone: "slate" },
  { value: "doing", label: "doing", icon: <CircleDot />, tone: "sky" },
  { value: "done", label: "done", icon: <CircleCheck />, tone: "mint" },
  { value: "cancelled", label: "cancelled", icon: <CircleX />, tone: "rose" },
];
export const PRIORITY: Opt<number>[] = [
  { value: 1, label: "P1", icon: <ChevronsUp />, tone: "rose", hint: "Высокий" },
  { value: 2, label: "P2", icon: <Equal />, tone: "amber", hint: "Средний" },
  { value: 3, label: "P3", icon: <ChevronsDown />, tone: "sky", hint: "Низкий" },
];
export const NOTE_KIND: Opt<string>[] = [
  { value: "note", label: "Note", icon: <FileText />, tone: "sky" },
  { value: "idea", label: "Idea", icon: <Lightbulb />, tone: "lilac" },
  { value: "reference", label: "Reference", icon: <BookMarked />, tone: "sand" },
];
