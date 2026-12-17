import fs from "node:fs/promises";
import path from "node:path";
import { getConfig } from "./config";
import { git, GitError } from "./git";
import { OPERATION_WORDS } from "./operations";
import { OFFLOAD_FILE } from "./scan";
import { trackedChanges } from "./status";
import type { Protocol, Repo } from "./types";
import { buildRemoteUrl, coerceCloneUrl, parseRemoteUrl, relativePathForUrl } from "./remotes";
import { finishProbe, gateDecision, isProbing, refusedResult, sshHostsOf, startProbe, type HostGate } from "./hostGate";
import { errorDetails, errorMessage } from "./util";

export interface OpResult {
  fullPath: string;
  relativePath: string;
  ok: boolean;
  skipped?: string;
  error?: string;
  /** The error with git's command and full stderr, for "Copy Failures". */
  details?: string;
  /** The SSH agent didn't sign: every other request to the same SSH host would wait for the same approval. */
  sshAgentRefused?: boolean;
}

export function failed(base: Pick<OpResult, "fullPath" | "relativePath">, error: unknown): OpResult {
  return {
    ...base,
    ok: false,
    error: errorMessage(error),
    details: errorDetails(error),
    sshAgentRefused: error instanceof GitError && error.sshAgentRefused,
  };
}

export const NETWORK_TIMEOUT = 120_000;

/** Further attempts of a network git call whose SSH connection the server dropped. */
export const DROPPED_CONNECTION_RETRIES = 2;

/**
 * A server that refuses more connections (sshd's MaxStartups) drops them right away. A connection closed
 * after longer was most likely waiting for the SSH agent's approval, which a retry would only repeat.
 */
export const QUICK_DROP_MS = 10_000;

/** The pause before the next attempt after a dropped connection: random, so retries don't arrive at once. */
export function droppedConnectionPause(attempt: number): number {
  return (attempt + 1) * (1_000 + Math.random() * 2_000);
}

/** git's arguments for Fetch All / Pull All on one repo; pulls are fast-forward only. */
export const SYNC_ARGS = { fetch: ["fetch", "--all", "--prune"], pull: ["pull", "--ff-only"] } as const;

/** Why a fetch leaves a repo alone, or undefined when it fetches. */
export function fetchSkip(repo: Repo): OpResult | undefined {
  const base = { fullPath: repo.fullPath, relativePath: repo.relativePath };
  if (repo.remotes.length === 0) return { ...base, ok: true, skipped: "no remotes" };
  return undefined;
}

/** Why a pull leaves a repo alone (dirty, detached, upstream-less, …), or undefined when it pulls. */
export function pullSkip(repo: Repo): OpResult | undefined {
  const base = { fullPath: repo.fullPath, relativePath: repo.relativePath };
  if (repo.remotes.length === 0) return { ...base, ok: true, skipped: "no remotes" };
  if (!repo.status) return { ...base, ok: false, error: repo.error ?? "status unknown" };
  if (repo.operation) return { ...base, ok: true, skipped: OPERATION_WORDS[repo.operation].reason.toLowerCase() };
  if (repo.status.detached) return { ...base, ok: true, skipped: "detached HEAD" };
  if (!repo.status.upstream) return { ...base, ok: true, skipped: "no upstream" };
  if (repo.status.conflicted > 0) return { ...base, ok: true, skipped: "merge conflicts" };
  // Untracked files don't stop a fast-forward; git refuses on its own when one would be overwritten.
  if (trackedChanges(repo.status) > 0) return { ...base, ok: true, skipped: "uncommitted changes" };
  return undefined;
}

/**
 * Runs a fetch or pull again when the server dropped the SSH connection (`GitError.connectionDropped`):
 * fetching again is harmless, and a fast-forward pull only merges once its fetch got through. Each retry
 * waits a random, growing pause, so the retries of a bulk run don't arrive at once again.
 */
async function retryDroppedConnection(cwd: string, args: string[]): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const started = Date.now();
    try {
      await git(cwd, args, { timeoutMs: NETWORK_TIMEOUT });
      return;
    } catch (error) {
      const quickDrop = error instanceof GitError && error.connectionDropped && Date.now() - started < QUICK_DROP_MS;
      if (attempt >= DROPPED_CONNECTION_RETRIES || !quickDrop) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, droppedConnectionPause(attempt)));
    }
  }
}

export async function fetchRepo(repo: Repo): Promise<OpResult> {
  const base = { fullPath: repo.fullPath, relativePath: repo.relativePath };
  const skip = fetchSkip(repo);
  if (skip) return skip;
  try {
    await retryDroppedConnection(repo.fullPath, [...SYNC_ARGS.fetch]);
    return { ...base, ok: true };
  } catch (error) {
    return failed(base, error);
  }
}

/** Fast-forward pull only; dirty, detached, and upstream-less repos are skipped, never touched. */
export async function pullRepo(repo: Repo): Promise<OpResult> {
  const base = { fullPath: repo.fullPath, relativePath: repo.relativePath };
  const skip = pullSkip(repo);
  if (skip) return skip;
  try {
    await retryDroppedConnection(repo.fullPath, [...SYNC_ARGS.pull]);
    return { ...base, ok: true };
  } catch (error) {
    return failed(base, error);
  }
}

/** The checked-out branch has commits but was never pushed: there is an origin, but no upstream yet. */
export function hasUnpublishedBranch(repo: Repo): boolean {
  return !!repo.origin && !!repo.status && !repo.status.detached && !repo.status.upstream && !!repo.lastCommitAt;
}

const PUBLISH_ARGS = ["push", "--set-upstream", "origin", "HEAD"] as const;

/** Push the checked-out branch to origin under the same name and track it from now on. */
export async function publishBranch(fullPath: string): Promise<void> {
  await retryDroppedConnection(fullPath, [...PUBLISH_ARGS]);
}

/**
 * What a push of the checked-out branch would do: `push` its commits to origin/<branch>, `publish` a
 * branch without upstream, or nothing (`blocked` says why, undefined: there is nothing to push).
 */
export type PushState = { kind: "push"; ahead: number } | { kind: "publish" } | { kind: "blocked"; reason: string };

export function pushStateOf(repo: Repo): PushState | undefined {
  const status = repo.status;
  if (repo.error || !status || status.detached) return undefined;
  if (!status.upstream) return hasUnpublishedBranch(repo) ? { kind: "publish" } : undefined;
  if (status.ahead === 0) return undefined;
  // Only ever to origin under the same name: a branch tracking another remote (a fork's upstream) or
  // another branch name is no everyday push.
  if (status.upstream !== `origin/${status.branch}`) {
    return { kind: "blocked", reason: `tracks ${status.upstream}, not origin/${status.branch}` };
  }
  if (status.behind > 0) return { kind: "blocked", reason: `diverged from ${status.upstream}, pull or rebase first` };
  return { kind: "push", ahead: status.ahead };
}

/** Whether the checked-out branch has something to push or publish. */
export function needsPush(repo: Repo): boolean {
  const state = pushStateOf(repo);
  return state?.kind === "push" || state?.kind === "publish";
}

/**
 * Pushes the checked-out branch to origin, or publishes it without upstream. Never forced: a remote
 * with new commits rejects the push, and the result says so.
 */
export async function pushRepo(repo: Repo): Promise<OpResult> {
  const base = { fullPath: repo.fullPath, relativePath: repo.relativePath };
  const state = pushStateOf(repo);
  if (!state) return { ...base, ok: true, skipped: "nothing to push" };
  if (state.kind === "blocked") return { ...base, ok: true, skipped: state.reason };
  try {
    // Pushing again after a dropped connection is harmless: the refs either moved or they didn't.
    await retryDroppedConnection(
      repo.fullPath,
      state.kind === "publish" ? [...PUBLISH_ARGS] : ["push", "origin", "HEAD"],
    );
    return { ...base, ok: true };
  } catch (error) {
    const result = failed(base, error);
    // git's last error line only says "failed to push some refs"; the reason sits in the "[rejected]" line.
    if (result.details?.includes("[rejected]")) {
      result.error = "origin has commits this branch doesn't have yet: pull first, then push again";
    }
    return result;
  }
}

export interface RunListener {
  onStart?: (repo: Repo) => void;
  /** `done` counts the repos finished so far, this one included. */
  onResult?: (result: OpResult, done: number, total: number) => void;
  /** SSH hosts whose first request has been running a while: maybe it waits for the SSH agent's approval. */
  onSlowSshHosts?: (hosts: string[]) => void;
}

/** A first request to an SSH host that takes longer than this may be waiting for the agent's approval. */
export const SLOW_SSH_MS = 4_000;

/**
 * Runs `op` on `concurrency` repos at a time, reaching each SSH host with one request first
 * (`hostGate`). While a host's first request runs, its other repos stay queued and hold no slot: the
 * slots take the first repo that may run, and only wait when every repo left waits for some host.
 */
export async function runOnRepos(
  repos: Repo[],
  op: (repo: Repo) => Promise<OpResult>,
  concurrency: number,
  listener: RunListener = {},
): Promise<OpResult[]> {
  const results = new Array<OpResult>(repos.length);
  const queue = repos.map((repo, index) => ({ repo, index, hosts: sshHostsOf(repo) }));
  const gate: HostGate = {};
  const slowHosts = new Set<string>();
  let done = 0;
  let probeEnded = signal();

  const start = (repo: Repo) => {
    listener.onStart?.(repo);
    return op(repo);
  };
  /** The first repo that may run, with what it does; several hosts at once only when nothing else could. */
  const take = () => {
    for (const allowSeveral of [false, !isProbing(gate)]) {
      const position = queue.findIndex((item) => gateDecision(gate, item.hosts, allowSeveral).kind !== "wait");
      if (position !== -1) {
        const [item] = queue.splice(position, 1);
        return { ...item, decision: gateDecision(gate, item.hosts, allowSeveral) };
      }
    }
    return undefined;
  };
  const probe = async (repo: Repo, hosts: string[]) => {
    startProbe(gate, hosts);
    const timer = setTimeout(() => {
      hosts.forEach((host) => slowHosts.add(host));
      listener.onSlowSshHosts?.([...slowHosts]);
    }, SLOW_SSH_MS);
    let result: OpResult | undefined;
    try {
      result = await start(repo);
      return result;
    } finally {
      clearTimeout(timer);
      if (result) finishProbe(gate, hosts, result);
      else hosts.forEach((host) => delete gate[host]);
      if (hosts.some((host) => slowHosts.delete(host))) listener.onSlowSshHosts?.([...slowHosts]);
      probeEnded.resolve();
      probeEnded = signal();
    }
  };
  const runItem = ({ repo, decision }: NonNullable<ReturnType<typeof take>>): Promise<OpResult> => {
    if (decision.kind === "refused") return Promise.resolve(refusedResult(repo, decision));
    return decision.kind === "probe" ? probe(repo, decision.hosts) : start(repo);
  };

  const worker = async () => {
    while (queue.length > 0) {
      const item = take();
      if (!item) {
        // Everything left waits for a host's first request, which another slot is running.
        await probeEnded.promise;
        continue;
      }
      results[item.index] = await runItem(item);
      listener.onResult?.(results[item.index], ++done, repos.length);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, repos.length)) }, worker));
  return results;
}

function signal(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((settle) => (resolve = settle));
  return { promise, resolve };
}

export function summarizeResults(results: OpResult[]): { ok: number; skipped: number; failed: OpResult[] } {
  return {
    ok: results.filter((r) => r.ok && !r.skipped).length,
    skipped: results.filter((r) => r.skipped).length,
    failed: results.filter((r) => !r.ok),
  };
}

export function failureReport(failed: OpResult[]): string {
  return failed.map((r) => `${r.relativePath}: ${r.error}`).join("\n");
}

export interface ClonePlan {
  url: string;
  destination: string;
  relativePath: string;
}

/**
 * Where a URL should be cloned inside the root: root/host/owner/repo.
 * `protocolOverride` rewrites the clone URL; by default the pasted protocol is kept.
 */
export function planClone(
  root: string,
  input: string,
  defaultProtocol: Protocol,
  protocolOverride?: Protocol,
): ClonePlan | undefined {
  const url = coerceCloneUrl(input, defaultProtocol);
  if (!url) return undefined;
  const parsed = parseRemoteUrl(url);
  if (!parsed) return undefined;
  const finalUrl = protocolOverride ? buildRemoteUrl(parsed.host, parsed.path, protocolOverride) : url;
  const relativePath = relativePathForUrl(url);
  if (!relativePath) return undefined;
  return { url: finalUrl, destination: path.join(root, relativePath), relativePath };
}

/**
 * Make sure a new repository can go to `destination`: it must be missing or empty apart from a
 * stray .DS_Store, which is removed (git refuses to clone into a non-empty directory).
 * Returns whether the folder is missing, so a rollback knows whether to remove it again.
 */
export async function prepareDestination(destination: string, relativePath: string): Promise<boolean> {
  let existing: string[];
  try {
    existing = await fs.readdir(destination);
  } catch (error) {
    // Only a missing folder counts as new: a rollback removes new folders, and a file (ENOTDIR)
    // or an unreadable folder at this path is not ours to remove.
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return true;
    if (code === "ENOTDIR") throw new Error(`Destination already exists: ${destination}`);
    throw error;
  }
  const meaningful = existing.filter((n) => n !== ".DS_Store");
  if (meaningful.length === 1 && meaningful[0] === OFFLOAD_FILE) {
    throw new Error(`This repo is offloaded at ${relativePath} — use “Restore Local Copy” instead.`);
  }
  if (meaningful.length > 0) {
    throw new Error(`Destination already exists: ${destination}`);
  }
  await fs.rm(path.join(destination, ".DS_Store"), { force: true });
  return false;
}

export async function cloneRepo(plan: ClonePlan): Promise<void> {
  await prepareDestination(plan.destination, plan.relativePath);
  await fs.mkdir(path.dirname(plan.destination), { recursive: true });
  await git(path.dirname(plan.destination), ["clone", "--", plan.url, plan.destination], { timeoutMs: 15 * 60_000 });
}

/**
 * Remove now-empty parent directories between `from` (exclusive) and `root` (exclusive). The projects
 * folder stays even when empty, should it sit inside the root: it is where new projects go.
 */
export async function pruneEmptyParents(root: string, from: string): Promise<void> {
  let dir = path.dirname(from);
  const resolvedRoot = path.resolve(root);
  const { projectsRoot } = getConfig();
  while (path.resolve(dir) !== resolvedRoot && path.resolve(dir).startsWith(resolvedRoot + path.sep)) {
    if (path.resolve(dir) === projectsRoot) return;
    try {
      const names = (await fs.readdir(dir)).filter((n) => n !== ".DS_Store");
      if (names.length > 0) return;
      await fs.rm(path.join(dir, ".DS_Store"), { force: true });
      await fs.rmdir(dir);
    } catch {
      return; // stop pruning on any error; leftover empty dirs are harmless
    }
    dir = path.dirname(dir);
  }
}

/** relocateRepo only moves into a path that does not exist at all. */
export async function assertRelocationTarget(target: string): Promise<void> {
  try {
    await fs.stat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  throw new Error(`Target already exists: ${target}`);
}

/** Move a repo to the location its origin URL implies. Returns the new absolute path. */
export async function relocateRepo(root: string, repo: Repo, targetRelativePath: string): Promise<string> {
  const target = path.join(root, targetRelativePath);
  await assertRelocationTarget(target);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.rename(repo.fullPath, target);
  await pruneEmptyParents(root, repo.fullPath);
  return target;
}
