/// <reference types="@raycast/api">

/* 🚧 🚧 🚧
 * This file is auto-generated from the extension's manifest.
 * Do not modify manually. Instead, update the `package.json` file.
 * 🚧 🚧 🚧 */

/* eslint-disable @typescript-eslint/ban-types */

type ExtensionPreferences = {
  /** Repositories Root - Folder containing all repositories, organized as host/owner/repo (git-get layout). */
  "reposRoot": string,
  /** Projects Folder - Folder whose subfolders are your projects, one project per folder: work in progress that lives on no host, either a git repository without a remote or a plain folder without git. Search Projects lists them, and Create Project makes new ones. */
  "projectsRoot": string,
  /** Default Protocol - Protocol used when cloning bare paths (e.g. github.com/owner/repo) and when suggesting origin URLs. */
  "defaultProtocol": "ssh" | "https",
  /** Max Scan Depth - How many folder levels below the root to search for repositories. 3 covers host/owner/repo; increase for GitLab subgroups. */
  "scanDepth": "3" | "4" | "5" | "6" | "7" | "8" | "9" | "10",
  /** Network Concurrency - How many repositories Fetch All / Pull All sync at the same time. Higher values finish faster but put more load on the SSH agent (e.g. 1Password) and the network. */
  "networkConcurrency": "1" | "2" | "4" | "6" | "8" | "12" | "16",
  /** Host Aliases - Comma-separated alias=host pairs mapping a folder name under the root to the real remote host, e.g. “buw=git.uni-wuppertal.de, overleaf.com=git.overleaf.com”. Aliases may be any folder name. */
  "hostAliases"?: string,
  /** Host-Only Comparison - Comma-separated hosts (alias or real host) whose repos are audited by host only — the folder path below the host may differ from the remote path (e.g. Overleaf’s opaque project IDs). */
  "hostOnlyHosts"?: string,
  /** Push-to-Create Hosts - Comma-separated hosts (alias or real host) that create a repository when the first push arrives, e.g. “gitlab.com”. New repositories and forks there are pushed right away; on other hosts you create them on the website first. GitHub creates nothing on push; tick “GitHub CLI” in the form instead. */
  "pushToCreateHosts"?: string,
  /** Upstream Remote - Name of the remote that marks a repository as a fork and is used by “Sync from Upstream”. */
  "upstreamRemoteName": string,
  /** Default Namespaces - Comma-separated host=namespace pairs preselected when forking or creating a repository, e.g. “gitlab.com=me/subgroup, github.com=MyUser”. Switching the host in a form picks that host’s namespace; hosts without an entry start empty. */
  "defaultForkNamespaces"?: string,
  /** Editor - Application used by the “Open in Editor” action. */
  "editorApp"?: import("@raycast/api").Application,
  /** Terminal - Application used by the “Open in Terminal” action. Terminal.app, iTerm2, kitty, Alacritty, WezTerm, Ghostty, and Warp all open in the repository folder; Terminal.app, iTerm2, Ghostty, and Warp open it as a new tab when a window is already open. */
  "terminalApp"?: import("@raycast/api").Application,
  /** Primary Action - What Enter does on a repository or project in Search Repositories and Search Projects (in launchers that run it on a click, a click too). When it is not Open in Editor, the editor moves to ⌘↵. Show Details only shows them, so a click on another repository keeps them open; ⌘I hides them. */
  "primaryAction": "editor" | "terminal" | "finder" | "details" | "remote",
  /** Git Tool - A terminal git tool, run in the repository folder by “Open in …” (⌘⇧T) in the terminal chosen above, e.g. lazygit, gitui, or tig status. It runs through your login shell, with the PATH your login files set up (e.g. Homebrew's in ~/.zprofile); when it quits, your shell opens in the folder. Leave empty to hide the action. Works with Terminal.app, iTerm2, Ghostty, kitty, Alacritty, and WezTerm. */
  "gitTool"?: string,
  /** Git Client - A git app such as Fork, Tower, or GitHub Desktop, opened on the repository by “Open in …” (⌘⇧G). Leave empty to hide the action. */
  "gitClientApp"?: import("@raycast/api").Application
}

/** Preferences accessible in all the extension's commands */
declare type Preferences = ExtensionPreferences

declare namespace Preferences {
  /** Preferences accessible in the `search-repos` command */
  export type SearchRepos = ExtensionPreferences & {}
  /** Preferences accessible in the `search-projects` command */
  export type SearchProjects = ExtensionPreferences & {}
  /** Preferences accessible in the `clone-repo` command */
  export type CloneRepo = ExtensionPreferences & {}
  /** Preferences accessible in the `create-repo` command */
  export type CreateRepo = ExtensionPreferences & {}
  /** Preferences accessible in the `create-project` command */
  export type CreateProject = ExtensionPreferences & {}
  /** Preferences accessible in the `fetch-all` command */
  export type FetchAll = ExtensionPreferences & {}
  /** Preferences accessible in the `pull-all` command */
  export type PullAll = ExtensionPreferences & {}
  /** Preferences accessible in the `pull-all-daily` command */
  export type PullAllDaily = ExtensionPreferences & {}
  /** Preferences accessible in the `export-repos` command */
  export type ExportRepos = ExtensionPreferences & {}
  /** Preferences accessible in the `import-repos` command */
  export type ImportRepos = ExtensionPreferences & {}
  /** Preferences accessible in the `menubar-status` command */
  export type MenubarStatus = ExtensionPreferences & {}
}

declare namespace Arguments {
  /** Arguments passed to the `search-repos` command */
  export type SearchRepos = {}
  /** Arguments passed to the `search-projects` command */
  export type SearchProjects = {}
  /** Arguments passed to the `clone-repo` command */
  export type CloneRepo = {
  /** Repository URL */
  "url": string
}
  /** Arguments passed to the `create-repo` command */
  export type CreateRepo = {
  /** Repository Name */
  "name": string
}
  /** Arguments passed to the `create-project` command */
  export type CreateProject = {
  /** Project Name */
  "name": string
}
  /** Arguments passed to the `fetch-all` command */
  export type FetchAll = {}
  /** Arguments passed to the `pull-all` command */
  export type PullAll = {}
  /** Arguments passed to the `pull-all-daily` command */
  export type PullAllDaily = {}
  /** Arguments passed to the `export-repos` command */
  export type ExportRepos = {}
  /** Arguments passed to the `import-repos` command */
  export type ImportRepos = {}
  /** Arguments passed to the `menubar-status` command */
  export type MenubarStatus = {}
}

