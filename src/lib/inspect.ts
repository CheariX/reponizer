import fs from "node:fs/promises";
import path from "node:path";
import { getConfig } from "./config";
import { inspectFork } from "./fork";
import { inspectConfigCommands } from "./configCommands";
import { git } from "./git";
import { checkProjectRemotes, checkRemotes, normalizeRemoteUrl } from "./remotes";
import { findProjectDirs, findRepoDirs, isProjectPath, OFFLOAD_FILE } from "./scan";
import { directorySizes } from "./sizes";
import { parseStatus } from "./status";
import type {
  OffloadedRepo,
  PlainFolder,
  Protocol,
  RemoteInfo,
  Repo,
  RepoEntry,
  RepoEntryBase,
  RepoIndex,
} from "./types";
import { errorMessage, mapConcurrent } from "./util";
import { readOffloadFile } from "./offload";

function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

/** Section title and group of every project. */
export const PROJECTS_GROUP = "Projects";

function baseFields(root: string, fullPath: string): Omit<RepoEntryBase, "sizeBytes"> {
  const name = path.basename(fullPath);
  if (isProjectPath(getConfig().projectsRoot, fullPath)) {
    return { name, relativePath: name, fullPath, group: PROJECTS_GROUP, project: true };
  }
  const relativePath = toPosix(path.relative(root, fullPath));
  return { name, relativePath, fullPath, group: toPosix(path.dirname(relativePath)) };
}

export function parseRemoteLines(output: string): RemoteInfo[] {
  const byName = new Map<string, RemoteInfo>();
  for (const line of output.split("\n")) {
    const match = /^(\S+)\t(.+?) \((fetch|push)\)$/.exec(line);
    if (!match) continue;
    const [, name, url, kind] = match;
    const existing = byName.get(name) ?? { name, fetchUrl: "" };
    if (kind === "fetch") existing.fetchUrl = url;
    else existing.pushUrl = url;
    byName.set(name, existing);
  }
  // remotes configured push-only still need a usable fetchUrl for display/compare
  for (const remote of byName.values()) {
    if (!remote.fetchUrl && remote.pushUrl) remote.fetchUrl = remote.pushUrl;
  }
  return [...byName.values()];
}

/**
 * When HEAD last moved, from the mtime of its reflog. Best effort: worktrees and submodules, whose
 * `.git` is a file, and repos with reflogs disabled yield undefined.
 */
async function headReflogTime(fullPath: string): Promise<string | undefined> {
  try {
    return (await fs.stat(path.join(fullPath, ".git", "logs", "HEAD"))).mtime.toISOString();
  } catch {
    return undefined;
  }
}

export async function inspectRepo(root: string, fullPath: string, protocol: Protocol): Promise<Repo> {
  const base = baseFields(root, fullPath);
  try {
    const [remotesOut, statusOut, stashOut, lastCommitAt, headMovedAt, configCommands] = await Promise.all([
      git(fullPath, ["remote", "-v"]),
      git(fullPath, ["status", "--porcelain=v2", "--branch"]),
      git(fullPath, ["stash", "list", "--format=%gd"]),
      git(fullPath, ["log", "-1", "--format=%cI"]).catch(() => undefined), // fails on empty repos
      headReflogTime(fullPath),
      inspectConfigCommands(fullPath),
    ]);
    const remotes = parseRemoteLines(remotesOut);
    const stashes = stashOut ? stashOut.split("\n").filter(Boolean).length : 0;
    const origin = remotes.find((r) => r.name === "origin");
    const status = parseStatus(statusOut, stashes);
    // Only repos that actually carry an upstream remote pay for the extra ref lookups.
    const fork = await inspectFork(
      fullPath,
      remotes,
      origin,
      getConfig().upstreamRemoteName,
      status.detached ? undefined : status.branch,
    ).catch(() => undefined);
    return {
      kind: "repo",
      ...base,
      remotes,
      origin,
      status,
      remoteCheck: base.project ? checkProjectRemotes(remotes) : checkRemotes(base.relativePath, remotes, protocol),
      fork,
      lastCommitAt: lastCommitAt || undefined,
      headMovedAt,
      configCommands,
    };
  } catch (error) {
    return {
      kind: "repo",
      ...base,
      remotes: [],
      remoteCheck: { state: "unknown", message: "Repository could not be inspected." },
      error: errorMessage(error),
    };
  }
}

export async function inspectOffloaded(root: string, fullPath: string): Promise<OffloadedRepo> {
  const base = baseFields(root, fullPath);
  try {
    const data = await readOffloadFile(fullPath);
    return {
      kind: "offloaded",
      ...base,
      originUrl: data.origin,
      remotes: data.remotes,
      branch: data.branch,
      offloadedAt: data.offloadedAt,
      lastKnownSizeBytes: data.sizeBytes,
    };
  } catch (error) {
    return {
      kind: "offloaded",
      ...base,
      originUrl: "",
      remotes: [],
      error: `Invalid ${OFFLOAD_FILE}: ${errorMessage(error)}`,
    };
  }
}

/**
 * Most recent change directly inside a folder: the newest mtime among its direct children, or the
 * folder's own without any. Edits deeper down only show when they replace a file (atomic saves touch
 * the enclosing folder); walking the whole tree would make every scan as slow as du. The folder's own
 * mtime is left out otherwise, since Finder rewriting .DS_Store would bump it on every visit.
 */
async function latestModification(fullPath: string): Promise<string | undefined> {
  const names = (await fs.readdir(fullPath)).filter((name) => name !== ".DS_Store");
  const paths = names.length > 0 ? names.map((name) => path.join(fullPath, name)) : [fullPath];
  // A child removed between readdir and lstat has no time to contribute; any other failure counts.
  const stats = await Promise.all(
    paths.map((p) =>
      fs.lstat(p).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      }),
    ),
  );
  const newest = Math.max(...stats.map((stat) => stat?.mtimeMs ?? 0));
  return newest > 0 ? new Date(newest).toISOString() : undefined;
}

export async function inspectPlainFolder(root: string, fullPath: string): Promise<PlainFolder> {
  const base = baseFields(root, fullPath);
  try {
    return { kind: "folder", ...base, project: true, modifiedAt: await latestModification(fullPath) };
  } catch (error) {
    return { kind: "folder", ...base, project: true, error: `Folder could not be read: ${errorMessage(error)}` };
  }
}

/** Flag entries whose origin points to the same repository (likely duplicate checkouts). */
export function markDuplicates(entries: RepoEntry[]): void {
  const byOrigin = new Map<string, Repo[]>();
  for (const entry of entries) {
    if (entry.kind !== "repo") continue;
    entry.duplicateOf = undefined;
    const normalized = entry.origin && normalizeRemoteUrl(entry.origin.fetchUrl);
    if (!normalized) continue;
    const list = byOrigin.get(normalized) ?? [];
    list.push(entry);
    byOrigin.set(normalized, list);
  }
  for (const repos of byOrigin.values()) {
    if (repos.length < 2) continue;
    for (const repo of repos) {
      repo.duplicateOf = repos.filter((r) => r !== repo).map((r) => r.relativePath);
    }
  }
}

export interface BuildIndexOptions {
  /** Reuse sizes from a previous index instead of re-running du (fast refreshes). */
  previousSizes?: Map<string, number>;
  onProgress?: (done: number, total: number) => void;
}

export async function buildIndex(
  root: string,
  maxDepth: number,
  protocol: Protocol,
  options: BuildIndexOptions = {},
): Promise<RepoIndex> {
  try {
    const stat = await fs.stat(root);
    if (!stat.isDirectory()) throw new Error("not a directory");
  } catch {
    throw new Error(`Repositories root not found: ${root}. Set it in the extension preferences.`);
  }

  const { projectsRoot } = getConfig();
  const found = await findRepoDirs(root, maxDepth, projectsRoot);
  const projects = projectsRoot ? await findProjectDirs(projectsRoot, root) : { repos: [], folders: [] };
  const total = found.repos.length + found.offloaded.length + projects.repos.length + projects.folders.length;
  let done = 0;
  const tick = () => options.onProgress?.(++done, total);

  const repos = await mapConcurrent([...found.repos, ...projects.repos], 8, async (p) => {
    const repo = await inspectRepo(root, p, protocol);
    tick();
    return repo;
  });
  const offloaded = await mapConcurrent(found.offloaded, 8, async (p) => {
    const entry = await inspectOffloaded(root, p);
    tick();
    return entry;
  });

  const folders = await mapConcurrent(projects.folders, 8, async (p) => {
    const entry = await inspectPlainFolder(root, p);
    tick();
    return entry;
  });

  const entries: RepoEntry[] = [...repos, ...offloaded, ...folders].sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath),
  );
  markDuplicates(entries);

  if (options.previousSizes) {
    for (const entry of entries) entry.sizeBytes = options.previousSizes.get(entry.fullPath);
  } else {
    const sizes = await directorySizes(entries.map((e) => e.fullPath));
    for (const entry of entries) entry.sizeBytes = sizes.get(entry.fullPath);
  }

  return { root, scannedAt: new Date().toISOString(), entries };
}

/**
 * Re-examine a single path and return its current entry, or null when it is no entry anymore (e.g. it
 * was trashed): neither a repo nor an offload placeholder, nor a project.
 */
export async function inspectPath(root: string, fullPath: string, protocol: Protocol): Promise<RepoEntry | null> {
  let names: string[];
  try {
    names = await fs.readdir(fullPath);
  } catch {
    return null;
  }
  const isProject = isProjectPath(getConfig().projectsRoot, fullPath);
  let entry: RepoEntry;
  if (names.includes(".git")) entry = await inspectRepo(root, fullPath, protocol);
  else if (isProject) entry = await inspectPlainFolder(root, fullPath);
  else if (names.includes(OFFLOAD_FILE)) entry = await inspectOffloaded(root, fullPath);
  else return null;
  const sizes = await directorySizes([fullPath]);
  entry.sizeBytes = sizes.get(fullPath);
  return entry;
}
