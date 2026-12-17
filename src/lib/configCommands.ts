import { environment } from "@raycast/api";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { git } from "./git";
import type { ConfigCommands } from "./types";
import { errorMessage } from "./util";

/**
 * What in a repository's own `.git` makes git (or the tools around it: a shell prompt, lazygit, an
 * editor) run a command: executable config keys and hooks. Anything with write access to the folder —
 * a devcontainer or agent that has it mounted — can plant them, and they run on the host with the
 * user's rights the next time git looks at the repository. Reponizer's own calls already override the
 * worst ones (`git.ts`), but other tools don't, so the list warns before the user steps in.
 *
 * Read without running anything: `git config --file` parses one file without following includes (an
 * include is reported itself), and the hooks are listed from the file system.
 */

/** Values that only switch a key on or off; anything else names a command. */
const BOOLEAN = /^(true|false|yes|no|on|off|1|0|)$/i;

/** The filter `git lfs install --local` writes into a repository's config, by exact value: it runs git-lfs. */
const GIT_LFS_FILTER: Record<string, string> = {
  "filter.lfs.clean": "git-lfs clean -- %f",
  "filter.lfs.smudge": "git-lfs smudge -- %f",
  "filter.lfs.process": "git-lfs filter-process",
};

/** A config entry runs a command (`name` as `git config --list` prints it: section and key lowercased). */
export function runsCommand(name: string, value: string): boolean {
  const lower = name.toLowerCase();
  if (GIT_LFS_FILTER[lower] === value.trim()) return false;
  const first = lower.indexOf(".");
  const last = lower.lastIndexOf(".");
  if (first < 0) return false;
  const section = lower.slice(0, first);
  const key = lower.slice(last + 1);
  const hasSub = first !== last;
  const set = value.trim() !== "";
  switch (section) {
    case "core":
      if (key === "fsmonitor") return !BOOLEAN.test(value.trim());
      return ["hookspath", "sshcommand", "gitproxy", "pager", "editor", "askpass", "alternaterefscommand"].includes(
        key,
      );
    case "sequence":
      return key === "editor";
    case "pager":
      return !BOOLEAN.test(value.trim());
    case "diff":
      return hasSub ? key === "textconv" || key === "command" : key === "external";
    case "merge":
      return hasSub && key === "driver";
    case "filter":
      return hasSub && ["clean", "smudge", "process"].includes(key) && set;
    case "remote":
      return hasSub && (["uploadpack", "receivepack", "vcs"].includes(key) || (key === "url" && /^ext::/i.test(value)));
    case "protocol":
      return key === "allow" && /^(always|user)$/i.test(value.trim());
    case "credential":
      return key === "helper" && set;
    case "gpg":
      return key === "program" || key === "defaultkeycommand";
    case "alias":
      return value.trimStart().startsWith("!");
    case "include":
    case "includeif":
      return key === "path";
    case "submodule":
      return hasSub && key === "update" && value.trimStart().startsWith("!");
    case "difftool":
    case "mergetool":
    case "browser":
    case "man":
      return hasSub && (key === "cmd" || key === "path");
    case "uploadpack":
      return key === "packobjectshook";
    default:
      return false;
  }
}

/** The repository's git dir and common dir (they differ for a linked worktree); `.git` may be a file. */
function gitDirs(fullPath: string): { gitDir: string; commonDir: string } {
  const dotGit = path.join(fullPath, ".git");
  let gitDir = dotGit;
  if (fs.statSync(dotGit).isFile()) {
    const line = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, "utf8"))?.[1]?.trim();
    if (!line) throw new Error(".git file without a gitdir line");
    gitDir = path.resolve(fullPath, line);
  }
  const commonFile = path.join(gitDir, "commondir");
  const commonDir = fs.existsSync(commonFile)
    ? path.resolve(gitDir, fs.readFileSync(commonFile, "utf8").trim())
    : gitDir;
  return { gitDir, commonDir };
}

/** Entries of one config file that run commands, as "name=value" lines. */
async function commandEntries(fullPath: string, file: string): Promise<string[]> {
  if (!fs.existsSync(file)) return [];
  const out = await git(fullPath, ["config", "--file", file, "--no-includes", "--null", "--list"]);
  return out
    .split("\0")
    .filter(Boolean)
    .map((record) => {
      const newline = record.indexOf("\n");
      return newline < 0
        ? { name: record, value: "" }
        : { name: record.slice(0, newline), value: record.slice(newline + 1) };
    })
    .filter(({ name, value }) => runsCommand(name, value))
    .map(({ name, value }) => `${name}=${value}`);
}

/** The hooks `git lfs install` writes. */
const LFS_HOOKS = new Set(["pre-push", "post-checkout", "post-commit", "post-merge"]);

/** A double-quoted shell string that expands nothing: no `$`, backtick or other quote, backslashes only as `\n`. */
const INERT_STRING = String.raw`"[^"$\x60\\]*(?:\\n[^"$\x60\\]*)*"`;

/** The guard git-lfs puts first: echo (up to 3.3) or printf (3.4 on) a fixed message, then exit 2. */
const LFS_GUARD = new RegExp(
  String.raw`^command -v git-lfs >/dev/null 2>&1 \|\| \{ (?:echo >&2 |printf >&2 "\\n%s\\n\\n" )${INERT_STRING}; exit 2; \}$`,
);

/**
 * A hook exactly as `git lfs install` writes it: the guard, then `git lfs <its own name> "$@"`, nothing
 * else. It runs git-lfs, which the user installed; matched by its whole text, so nothing can hide in it.
 */
export function isGitLfsHook(name: string, content: string): boolean {
  if (!LFS_HOOKS.has(name)) return false;
  const lines = content.split("\n").filter((line) => line.trim() !== "");
  return (
    lines.length === 3 && lines[0] === "#!/bin/sh" && LFS_GUARD.test(lines[1]) && lines[2] === `git lfs ${name} "$@"`
  );
}

/** Executable hooks (git skips `.sample` files and files without the execute bit), with a hash of each. */
function hooks(commonDir: string): { name: string; hash: string }[] {
  const dir = path.join(commonDir, "hooks");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => !name.endsWith(".sample") && !name.startsWith("."))
    .flatMap((name) => {
      const file = path.join(dir, name);
      try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || (stat.mode & 0o111) === 0) return [];
        const content = fs.readFileSync(file);
        if (isGitLfsHook(name, content.toString("utf8"))) return [];
        return [{ name, hash: createHash("sha256").update(content).digest("hex") }];
      } catch {
        // A dangling symlink runs nothing.
        return [];
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

const TRUST_FILE = "trusted-git-config.json";

/** Fingerprints the user trusted, by repository path. Kept outside the repositories, which could forge it. */
function readTrusted(): Record<string, string> {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(environment.supportPath, TRUST_FILE), "utf8"));
    return data && typeof data === "object" ? (data as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Trusts what the repository runs as of `fingerprint`; any change makes it untrusted again. Undefined revokes. */
export function setTrusted(fullPath: string, fingerprint: string | undefined): void {
  const trusted = readTrusted();
  if (fingerprint) trusted[fullPath] = fingerprint;
  else delete trusted[fullPath];
  fs.mkdirSync(environment.supportPath, { recursive: true });
  const target = path.join(environment.supportPath, TRUST_FILE);
  fs.writeFileSync(`${target}.tmp`, JSON.stringify(trusted, null, 2));
  fs.renameSync(`${target}.tmp`, target);
}

/** What the repository's own config and hooks run; undefined when nothing. Never throws. */
export async function inspectConfigCommands(fullPath: string): Promise<ConfigCommands | undefined> {
  try {
    const { gitDir, commonDir } = gitDirs(fullPath);
    const files = [...new Set([path.join(commonDir, "config"), path.join(gitDir, "config.worktree")])];
    const entries = (await Promise.all(files.map((file) => commandEntries(fullPath, file)))).flat();
    const hookList = hooks(commonDir);
    if (entries.length === 0 && hookList.length === 0) return undefined;
    const items = [
      ...new Set(entries.map((entry) => entry.slice(0, entry.indexOf("=")))),
      ...hookList.map((hook) => `hook ${hook.name}`),
    ];
    const fingerprint = createHash("sha256")
      .update([...entries.sort(), ...hookList.map((hook) => `hook ${hook.name} ${hook.hash}`)].join("\n"))
      .digest("hex");
    return { items, details: entries, fingerprint, trusted: readTrusted()[fullPath] === fingerprint };
  } catch (error) {
    return {
      items: [`could not check: ${errorMessage(error)}`],
      details: [],
      fingerprint: "",
      trusted: false,
    };
  }
}
