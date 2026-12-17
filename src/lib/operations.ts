import fs from "node:fs";
import path from "node:path";
import type { RepoOperation } from "./types";

/** How the list names an unfinished operation: the row's tag and the attention reason. */
export const OPERATION_WORDS: Record<RepoOperation, { tag: string; reason: string }> = {
  rebase: { tag: "rebasing", reason: "Rebase not finished" },
  merge: { tag: "merging", reason: "Merge not concluded" },
  "cherry-pick": { tag: "cherry-picking", reason: "Cherry-pick not finished" },
  revert: { tag: "reverting", reason: "Revert not finished" },
  bisect: { tag: "bisecting", reason: "Bisect still running" },
  am: { tag: "applying patches", reason: "Patch series (git am) not finished" },
};

/** The repository's git dir: `.git`, or where a `.git` file (linked worktree, submodule) points. */
function gitDirOf(fullPath: string): string | undefined {
  const dotGit = path.join(fullPath, ".git");
  try {
    if (fs.statSync(dotGit).isDirectory()) return dotGit;
    const line = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, "utf8"))?.[1]?.trim();
    return line ? path.resolve(fullPath, line) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The operation git is in the middle of, from the state files it keeps in the git dir until the operation
 * ends (the same ones `git status` reads for its hints). No git call.
 */
export function operationInProgress(fullPath: string): RepoOperation | undefined {
  const gitDir = gitDirOf(fullPath);
  if (!gitDir) return undefined;
  const has = (name: string) => fs.existsSync(path.join(gitDir, name));
  if (has("rebase-merge")) return "rebase";
  if (has("rebase-apply")) return has("rebase-apply/applying") ? "am" : "rebase";
  if (has("MERGE_HEAD")) return "merge";
  if (has("CHERRY_PICK_HEAD")) return "cherry-pick";
  if (has("REVERT_HEAD")) return "revert";
  if (has("BISECT_LOG")) return "bisect";
  return undefined;
}
