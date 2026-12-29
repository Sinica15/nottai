import type Database from "better-sqlite3";
import type { SearchHit } from "@pos/contracts";

export function initSearch(sqlite: Database.Database) {
  sqlite.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS search_idx USING fts5(type UNINDEXED, id UNINDEXED, title, body, tokenize='unicode61 remove_diacritics 2');`);
}

export class SearchIndex {
  constructor(private sqlite: Database.Database) {}
  upsert(type: string, id: string, title: string, body: string) {
    this.sqlite.prepare("DELETE FROM search_idx WHERE type = ? AND id = ?").run(type, id);
    this.sqlite.prepare("INSERT INTO search_idx (type, id, title, body) VALUES (?, ?, ?, ?)").run(type, id, title, body);
  }
  remove(type: string, id: string) { this.sqlite.prepare("DELETE FROM search_idx WHERE type = ? AND id = ?").run(type, id); }
  search(q: string, limit = 30): SearchHit[] {
    const tokens = q.match(/[\p{L}\p{N}_]+/gu) ?? [];
    return tokens.length ? this.match(tokens.map((t) => `"${t}"*`).join(" "), limit) : [];
  }
  /** Related material for an agent: any of the words, best matches first; long words lose their ending (Russian inflects). */
  related(q: string, limit = 30): SearchHit[] {
    const tokens = (q.match(/[\p{L}\p{N}_]+/gu) ?? []).filter((t) => t.length > 2);
    return tokens.length ? this.match(tokens.map((t) => `"${t.length > 5 ? t.slice(0, -2) : t}"*`).join(" OR "), limit) : [];
  }
  private match(match: string, limit: number): SearchHit[] {
    return this.sqlite.prepare(
      `SELECT type, id, title, snippet(search_idx, 3, '[', ']', '…', 12) AS snippet FROM search_idx WHERE search_idx MATCH ? ORDER BY rank LIMIT ?`,
    ).all(match, limit) as SearchHit[];
  }
}
