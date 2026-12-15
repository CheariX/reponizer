import { needsPush } from "./ops";
import { totalChanges } from "./status";
import { SYNC_WORDS, type SyncFailure } from "./syncState";
import type { RemoteCheckState, RepoEntry } from "./types";

export type Filter =
  | "all"
  | "attention"
  | "remote-issues"
  | "dirty"
  | "unsynced"
  | "unpushed"
  | "forks"
  | "fork-behind"
  | "offloaded"
  | "sync-failed"
  | "repos"
  | "projects"
  | `host:${string}`
  | `owner:${string}`;

/** Remote check states that ask for no fix: matching the location, or a project, which implies no origin. */
export function isExpectedRemoteState(state: RemoteCheckState): boolean {
  return state === "ok" || state === "project";
}

export function hasRemoteIssue(entry: RepoEntry): boolean {
  if (entry.error) return true;
  return entry.kind === "repo" && !isExpectedRemoteState(entry.remoteCheck.state);
}

/** Why the entry's last fetch or pull failed, as an attention reason. */
export function syncFailureReason(failure: SyncFailure): string {
  return `${SYNC_WORDS[failure.op].title} failed: ${failure.error}`;
}

/**
 * Reasons an entry needs attention; empty array means healthy. Shared by the list filter and the menu bar.
 * `syncFailure` is the entry's last failed fetch or pull (`syncState.readSyncFailures`), kept beside the index.
 */
export function attentionReasons(entry: RepoEntry, syncFailure?: SyncFailure): string[] {
  const reasons: string[] = [];
  if (entry.error) reasons.push(entry.error);
  if (syncFailure && entry.kind === "repo") reasons.push(syncFailureReason(syncFailure));
  if (entry.kind !== "repo") return reasons;
  if (!isExpectedRemoteState(entry.remoteCheck.state) && entry.remoteCheck.state !== "unknown") {
    reasons.push(entry.remoteCheck.message);
  }
  if (entry.duplicateOf?.length) reasons.push(`Same origin as ${entry.duplicateOf.join(", ")}`);
  if (entry.status) {
    if (entry.status.conflicted > 0) reasons.push("Merge conflicts");
    if (entry.status.ahead > 0 && entry.status.behind > 0) reasons.push("Diverged from upstream");
  }
  return reasons;
}

export function matchesFilter(entry: RepoEntry, filter: Filter, syncFailure?: SyncFailure): boolean {
  if (filter === "all") return true;
  if (filter === "attention") return attentionReasons(entry, syncFailure).length > 0;
  if (filter === "sync-failed") return entry.kind === "repo" && !!syncFailure;
  if (filter === "remote-issues") return hasRemoteIssue(entry);
  if (filter === "offloaded") return entry.kind === "offloaded";
  if (filter === "repos") return !entry.project;
  if (filter === "projects") return !!entry.project;
  if (filter === "dirty") {
    return entry.kind === "repo" && !!entry.status && totalChanges(entry.status) > 0;
  }
  if (filter === "unsynced") {
    return entry.kind === "repo" && !!entry.status && (entry.status.ahead > 0 || entry.status.behind > 0);
  }
  if (filter === "unpushed") {
    // A hint, not a problem: committed work waits for its push (or its branch for publishing).
    return entry.kind === "repo" && needsPush(entry);
  }
  if (filter === "forks") {
    return entry.kind === "repo" && !!entry.fork;
  }
  if (filter === "fork-behind") {
    // Opt-in filter only: trailing the upstream is normal for a fork, so it is no attention reason.
    return entry.kind === "repo" && !!entry.fork?.behind && entry.fork.behind > 0;
  }
  if (filter.startsWith("host:")) {
    return hostOf(entry) === filter.slice("host:".length);
  }
  if (filter.startsWith("owner:")) {
    return ownerOf(entry) === filter.slice("owner:".length);
  }
  return true;
}

/** First path segment; empty for projects, which live outside the host/owner/repo layout. */
export function hostOf(entry: RepoEntry): string {
  if (entry.project) return "";
  return entry.relativePath.split("/")[0] ?? "";
}

/**
 * Owner = the path segment directly below the host, across all hosts.
 * Empty for host/repo paths without an owner level (e.g. Overleaf project ids) and for projects.
 */
export function ownerOf(entry: RepoEntry): string {
  if (entry.project) return "";
  const segments = entry.relativePath.split("/");
  return segments.length >= 3 ? segments[1] : "";
}
