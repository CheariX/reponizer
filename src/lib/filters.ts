import { OPERATION_WORDS } from "./operations";
import { needsPush } from "./ops";
import { trackedChanges } from "./status";
import { SYNC_WORDS, type SyncFailure } from "./syncState";
import type { RemoteCheckState, RepoEntry } from "./types";

const STATUS_FILTERS = [
  "all",
  "attention",
  "remote-issues",
  "dirty",
  "uncommitted",
  "untracked",
  "unsynced",
  "unpushed",
  "forks",
  "fork-behind",
  "offloaded",
  "sync-failed",
] as const;

/** Filters of Search Repositories. */
export type Filter = (typeof STATUS_FILTERS)[number] | `host:${string}` | `owner:${string}`;

/** A remembered value may come from an earlier version, whose filters are gone. */
export function isFilter(value: unknown): value is Filter {
  if (typeof value !== "string") return false;
  if (value.startsWith("host:") || value.startsWith("owner:")) return true;
  return (STATUS_FILTERS as readonly string[]).includes(value);
}

/** Filters of Search Projects. */
export type ProjectFilter = "all" | "git" | "no-git" | "dirty" | "uncommitted";

export const PROJECT_FILTERS: { value: ProjectFilter; title: string }[] = [
  { value: "all", title: "All Projects" },
  { value: "git", title: "With Git" },
  { value: "no-git", title: "Without Git" },
  { value: "dirty", title: "Dirty" },
  { value: "uncommitted", title: "Uncommitted Changes" },
];

export function isProjectFilter(value: unknown): value is ProjectFilter {
  return PROJECT_FILTERS.some((filter) => filter.value === value);
}

export function matchesProjectFilter(entry: RepoEntry, filter: ProjectFilter): boolean {
  if (filter === "git") return entry.kind === "repo";
  if (filter === "no-git") return entry.kind === "folder";
  if (filter === "dirty" || filter === "uncommitted") return matchesFilter(entry, filter);
  return true;
}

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
  if (entry.operation) reasons.push(OPERATION_WORDS[entry.operation].reason);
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
  if (filter === "dirty") {
    // Anything a commit or an ignore rule would settle: tracked changes and untracked files alike.
    return entry.kind === "repo" && !!entry.status && trackedChanges(entry.status) + entry.status.untracked > 0;
  }
  if (filter === "uncommitted") {
    return entry.kind === "repo" && !!entry.status && trackedChanges(entry.status) > 0;
  }
  if (filter === "untracked") {
    return entry.kind === "repo" && !!entry.status && entry.status.untracked > 0;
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
