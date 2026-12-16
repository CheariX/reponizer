import type { RepoEntry } from "./types";

/**
 * The list does its own matching instead of the launcher's: Raycast and Tinycast match and rank
 * differently, and Tinycast keeps the list's order, so "home" showed chromium/…/depot_tools (a loose
 * match on "cHrOMium.googlEsource") above homelab, only because its section sorts first.
 *
 * Every word of the query must match. The name counts most: exactly, at its start, at the start of
 * one of its words (`tools` in `depot_tools`), anywhere in it; then the folders above it (host, owner),
 * then anywhere in the path.
 */
export function searchEntries(entries: RepoEntry[], query: string): RepoEntry[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return entries;
  return entries
    .map((entry, position) => ({ entry, position, score: entryScore(entry, terms) }))
    .filter((match): match is { entry: RepoEntry; position: number; score: number } => match.score !== undefined)
    .sort((a, b) => b.score - a.score || a.entry.name.length - b.entry.name.length || a.position - b.position)
    .map((match) => match.entry);
}

function entryScore(entry: RepoEntry, terms: string[]): number | undefined {
  let total = 0;
  for (const term of terms) {
    const score = termScore(entry, term);
    if (score === undefined) return undefined;
    total += score;
  }
  return total;
}

function termScore(entry: RepoEntry, term: string): number | undefined {
  const name = entry.name.toLowerCase();
  const path = entry.relativePath.toLowerCase();
  const folders = path.split("/").slice(0, -1);

  if (name === term) return 100;
  if (name.startsWith(term)) return 90;
  if (wordsOf(name).some((word) => word.startsWith(term))) return 70;
  if (name.includes(term)) return 50;
  if (folders.includes(term)) return 40;
  if (folders.some((folder) => folder.startsWith(term) || wordsOf(folder).some((word) => word.startsWith(term)))) {
    return 30;
  }
  if (path.includes(term)) return 10;
  return undefined;
}

function wordsOf(text: string): string[] {
  return text.split(/[^a-z0-9]+/).filter(Boolean);
}
