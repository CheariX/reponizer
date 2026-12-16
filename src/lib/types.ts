export type Protocol = "ssh" | "https";

/** Who can see a repository created on a host. */
export type Visibility = "private" | "public";

export interface RemoteInfo {
  name: string;
  fetchUrl: string;
  pushUrl?: string;
}

export interface RepoStatus {
  branch: string;
  detached: boolean;
  upstream?: string;
  ahead: number;
  behind: number;
  staged: number;
  unstaged: number;
  untracked: number;
  conflicted: number;
  stashes: number;
}

export type RemoteCheckState =
  | "ok" // origin matches the repo's location under the root
  | "mismatch" // origin points somewhere else than the location implies
  | "no-origin" // remotes exist, but none is named origin
  | "no-remotes" // repo has no remotes at all (e.g. freshly created locally)
  | "unstructured" // path is not host/owner/repo, so no expected origin can be derived
  | "project" // a project: local work in progress, so its location implies no origin
  | "unknown"; // repo could not be inspected

export interface RemoteCheck {
  state: RemoteCheckState;
  /** Expected origin URL (in the default protocol), when derivable from the path. */
  expectedUrl?: string;
  /** Actual origin fetch URL, when present. */
  actualUrl?: string;
  message: string;
}

/** A repo that carries an upstream remote — i.e. a fork of the repository that remote points at. */
export interface ForkInfo {
  /** Remote name the upstream was found under (the `upstreamRemoteName` preference). */
  remoteName: string;
  url: string;
  /** Path under the root the upstream URL maps to, when derivable. */
  relativePath?: string;
  /** Ref HEAD was compared against, e.g. "upstream/main". Absent when nothing was fetched yet. */
  ref?: string;
  /** Commits HEAD is ahead of / behind `ref`, as of the last fetch. */
  ahead?: number;
  behind?: number;
}

export interface RepoEntryBase {
  name: string;
  /** Path relative to the repos root, POSIX separators, e.g. "github.com/lonetis/reponizer". */
  relativePath: string;
  fullPath: string;
  /** Section grouping, e.g. "github.com/lonetis". */
  group: string;
  sizeBytes?: number;
  /**
   * Lives in the projects folder instead of under the repos root. Projects never nest, so their
   * relativePath is just the folder name and their group is always "Projects".
   */
  project?: boolean;
}

export interface Repo extends RepoEntryBase {
  kind: "repo";
  remotes: RemoteInfo[];
  origin?: RemoteInfo;
  status?: RepoStatus;
  remoteCheck: RemoteCheck;
  /** Set when an upstream remote makes this repo a fork. */
  fork?: ForkInfo;
  lastCommitAt?: string;
  /** Last change of HEAD's reflog (commit, checkout, pull, reset, …); absent without a reflog. */
  headMovedAt?: string;
  /** Relative paths of other repos sharing the same normalized origin. */
  duplicateOf?: string[];
  /** Commands the repository's own config and hooks run; absent when none. */
  configCommands?: ConfigCommands;
  /** Set when the repo could not be inspected (corrupt .git, git failure, …). */
  error?: string;
}

/** What a repository's own `.git` runs (`configCommands.ts`). */
export interface ConfigCommands {
  /** Short names: config keys ("core.fsmonitor") and hooks ("hook post-checkout"). */
  items: string[];
  /** The config entries as "name=value". */
  details: string[];
  /** Hash over entries and hook contents: trust holds while it stays the same. */
  fingerprint: string;
  /** The user trusted exactly this state. */
  trusted: boolean;
}

export interface OffloadedRepo extends RepoEntryBase {
  kind: "offloaded";
  originUrl: string;
  remotes: RemoteInfo[];
  branch?: string;
  offloadedAt?: string;
  /** Size on disk before the local copy was removed. */
  lastKnownSizeBytes?: number;
  /** Set when the placeholder file is unreadable or invalid. */
  error?: string;
}

/** A project without git: a plain folder in the projects folder. */
export interface PlainFolder extends RepoEntryBase {
  kind: "folder";
  project: true;
  /** Latest change among the folder's direct contents. */
  modifiedAt?: string;
  /** Set when the folder could not be read. */
  error?: string;
}

export type RepoEntry = Repo | OffloadedRepo | PlainFolder;

export interface RepoIndex {
  root: string;
  scannedAt: string;
  entries: RepoEntry[];
}
