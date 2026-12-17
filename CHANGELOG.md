# Reponizer Changelog

## [Uncommitted Changes] - {PR_MERGE_DATE}

- Uncommitted changes and untracked files are shown apart: a yellow pencil counts changes to tracked files, a muted question mark counts untracked files and folders, so a stray `.DS_Store` or a local `.vscode/` no longer looks like forgotten work
- New filters: "Uncommitted Changes" lists repositories with changes to tracked files, "Untracked Files" those with untracked files; "Dirty" (the former "Uncommitted Changes") still lists both. Search Projects gets the same "Dirty" and "Uncommitted Changes" filters
- A rebase, merge, cherry-pick, revert, bisect or patch series (`git am`) left unfinished shows as a tag on the row ("rebasing", "merging", …) and under "Needs Attention"; Pull and Sync from Upstream skip such a repository
- Pull All, Pull and Sync from Upstream no longer skip a repository just because it has untracked files; git still refuses when a pull would overwrite one
- Offload now always checks for untracked files, also when git is configured not to show them (`status.showUntrackedFiles=no`)
- The menu bar gets an "Uncommitted" section beside "Needs Attention" and "Unpushed"; each section shows its count and ends with an item that opens the list on the matching filter
- Choose which of the three sections the menu bar shows in the Repository Health command's preferences (all by default)

## [Primary Action] - {PR_MERGE_DATE}

- New "Primary Action" preference: choose what Enter does on a repository — Open in Editor (still the default), Open in Terminal, Show in Finder, Show Details, or Open on Remote Host. Launchers like Tinycast run it on a click too, so Show Details turns a click into selecting a repository with its details. When the editor isn't primary it moves to `⌘↵`, and Show in Finder to `⌘⇧↵`

## [Push] - {PR_MERGE_DATE}

- Push (`⌘S`): pushes the checked-out branch's new commits to its branch on `origin`, never forced. A branch that has diverged from `origin`, or tracks another remote (such as a fork's upstream), is not pushed and the toast says why; when `origin` got new commits since the last fetch, it asks you to pull first
- Publish Branch now shares that shortcut: on a branch that was never pushed, `⌘S` offers to publish it
- Push All (`⌘⇧S`) lists every repository with something to push: new commits on a tracked branch are selected, never-pushed branches are not, and repositories that can't be pushed are listed with the reason. Deselect what should stay local, then push the rest with `⌘S`
- New "Unpushed" filter, an "unpublished" tag on branches that were never pushed, and an "Unpushed" section in the menu bar that opens the list on that filter

## [Sync Progress] - {PR_MERGE_DATE}

- A fetch or pull that fails because the SSH agent didn't sign now says so, instead of git's "Could not read from remote repository": 1Password, for one, only flags its menu bar icon when Raycast or Tinycast asks for a key, and gives up after a minute unless you approve the request there
- Fetch All and Pull All first send one request to each SSH host and only then the rest, so an SSH agent that asks before signing asks once per host instead of once per repository; when the request isn't approved, the host's other repositories fail right away with the same reason instead of each waiting a minute. A repository counts every remote it reaches over SSH, such as the GitLab mirror of an Overleaf project, and while one host waits, the others go on
- Search ranks its results itself: a repository whose name matches comes first (exactly, at its start, at the start of a word, anywhere), then matches of the host or owner, then of the path; every word must match. Before, Tinycast could list a loose match from an earlier section first ("home" showed depot_tools above homelab)
- A fetch or pull whose SSH connection the server dropped right away (as servers do when many connections arrive at once) is tried up to twice more, and a failed one names ssh's reason — connection reset, permission denied, repository not found — instead of "Could not read from remote repository"
- Fetch All and Pull All run in the background, also when started from Search Repositories, and every git call runs in a process of its own, so a run goes on when the launcher hides (as it does while you approve an SSH request in 1Password's menu bar), when you open another command, and past Tinycast's minute for background commands
- Search Repositories shows the current run on top — how far it got, which repositories it works on, and a reminder to approve SSH in 1Password's menu bar when a host keeps it waiting — and then its outcome, with Show Failures, Copy Failures and a rerun
- Repositories whose last fetch or pull failed carry a red tag with the reason, also in their details, until a fetch or pull succeeds; the new "Sync Failures" filter lists them, and they count as needing attention in the menu bar
- The toast of Fetch All and Pull All carries the progress and the outcome in its title ("Fetching 34 of 109 · 2 failed", "Fetch failed for 2 of 109 repositories"), for launchers that show only the title, and its Show Failures action opens the list on the failed repositories

## [Projects] - {PR_MERGE_DATE}

- Projects: work in progress that lives on no host, in a projects folder of its own (`~/projects` by default, set under "Projects Folder" in the preferences). Every folder in it is one project — a git repository without a remote, or a plain folder without git
- Search Projects: a new command that lists your projects apart from your repositories, the one worked on last first (or by name or size), with filters for projects with git, without git, or with uncommitted changes
- Create Project: a new command (also `⌘N` in Search Projects) that makes a project with git (an empty git repository without a remote) or a project without git
- Projects are never flagged for their origin, are left out of Fetch All, Pull All, Push All and the export, and stay out of the host and owner filters and of the host and namespace suggestions
- Initialize Git Repository adds git to a project without it; once a project has an origin, Relocate Folder to Match Origin moves it among your repositories

## [Rex] - {PR_MERGE_DATE}

- Open in Terminal (`⌘T`) opens the repository in Rex as a new session named after the repository; macOS asks once to let Raycast control Rex

## [Daily Pull] - {PR_MERGE_DATE}

- Pull All Repositories Daily: a new command, disabled by default, that runs Pull All once a day in the background — same fast-forward-only pulls that skip dirty repositories; its subtitle shows when it last ran and how it went, and failures mark the command with the error

## [Sorting] - {PR_MERGE_DATE}

- Sorting: besides the grouped path order (still the default), show all repositories as one list sorted by last activity, name, or size — from the filter dropdown in the search bar or with Sort by (`⌥⌘S`); the choice is remembered, and so is the filter
- Last Activity puts the most recently worked-on repositories first: the later of the last commit and the last time HEAD moved (commit, checkout, pull, …), shown next to each repository; offloaded ones count from when they were offloaded

## [Terminal Tabs] - {PR_MERGE_DATE}

- Open in Terminal (`⌘T`) adds a tab to the terminal's open window instead of always opening a new window, in Terminal.app, Ghostty, and Warp (as iTerm2 already did); without an open window, it opens one. kitty, Alacritty, and WezTerm still open a new window

## [Create Repository] - {PR_MERGE_DATE}

- Create Repository: a new command and list action (`⌘N`) that sets up a new repository as an empty local copy in the right folder, with `origin` pointing at it and one empty initial commit; places the list would not find (inside another repository, deeper than the scan depth) are refused
- Every host works the same: hosts listed in the new "Push-to-Create Hosts" preference are pushed right away; anywhere else, or when that fails, you create the empty repository on the host's website (one click away) and push with Publish Branch
- For GitHub targets, a "GitHub CLI" checkbox opts in to creating the repository as private or public with the GitHub CLI (`gh`) and pushing right away
- Fork to… and Clone as Fork follow the same rules and push with Push to Origin; with the GitHub CLI opted into, forking someone else's GitHub repository makes a real GitHub fork. Forking a GitHub repository you already have a fork of stops with a message and changes nothing
- Create and fork both check the host first: a repository with commits at the target stops them before anything changes, and an existing empty repository is simply pushed to
- Publish Branch: push a branch that has never been pushed to `origin` and set it to track the pushed branch
- The notifications of Create Repository, Fork to…, and Push to Origin open the host's website to create a repository by hand instead of guessing its "new repository" page
- The "Default Fork Namespaces" preference is now "Default Namespaces" and also preselects the namespace for new repositories
- A real GitHub fork is only offered when the original's `origin` is a plain `github.com/owner/repo` URL; other origins are forked by creating a new repository instead
- Fixed: forking with “Keep the original local copy” and “All Branches and Tags” now also pushes the branches the checkout only tracks from its remote
- Fixed: searching the namespace field of the fork and clone forms (and the host field of the new create form) now filters the list, and text that matches nothing can be picked as a new namespace

## [Git Error Fixes] - {PR_MERGE_DATE}

- Fixed: cloning and forking repositories that use Git LFS no longer fail with "failed to find custom transfer command"
- Fixed: git errors now show the actual failure instead of git's progress output, and "Copy Error" copies the full git output

## [Fork Support] - {PR_MERGE_DATE}

- Fork awareness: repositories with an upstream remote are marked as forks, show how many commits they are behind their upstream, and can be filtered with the new "Forks" and "Forks Behind Upstream" filters
- Sync from Upstream: fast-forward a fork from its upstream, for a single repository or for all forks at once — never a merge
- Fork to…: fork any cloned repository to another host or namespace (`⌘⇧F`), with namespace autocompletion including GitLab subgroups and an optional new repository name; the new fork becomes `origin`, the previous origin is kept as the upstream remote, and the folder moves to its new place (optionally keeping the original checkout)
- Choose how much is pushed to a new fork: all branches and tags, only the current branch, or nothing yet; GitLab and Gitea create the target project on first push, and for GitHub the error message links to the page for creating it
- Clone Repository can now clone directly as a fork
- New preferences: "Upstream Remote" for the remote name that marks a fork, and "Default Fork Namespaces" for a per-host preselected namespace
- Fixed: importing a repository list now restores the extra remotes stored in the export (such as `upstream`) instead of only `origin`

## [Initial Version] - {PR_MERGE_DATE}

- Search Repositories: hierarchical overview grouped by host and owner, search, status filters, and a detail panel
- Repo status at a glance: branch, ahead/behind counts, uncommitted changes, merge conflicts, stashes, and size on disk
- Remote auditing: flags repositories whose `origin` does not match their location, repositories without remotes, and duplicates — with one-key fixes for the origin URL or the folder location
- Remote management: add, edit, rename, and delete remotes, and switch any remote between SSH and HTTPS
- Host aliases: map short folder names such as `buw` to real hosts such as `git.uni-wuppertal.de`, honored by auditing, cloning, relocation, and duplicate detection
- Host-only comparison: audit hosts with opaque repository paths (such as Overleaf project IDs) by host identity alone
- Clone Repository: paste any git URL or a bare `github.com/owner/repo` path and it lands in the right folder, keeping the protocol you pasted
- Fetch All and Pull All: bulk sync with progress and a failure report; pulls are fast-forward only and skip repositories that are dirty, detached, or without an upstream
- Configurable network concurrency for bulk sync, for SSH agents that struggle with parallel connections
- Offload local copies: verify a repository is fully pushed, free its disk space, and keep a placeholder to restore it later
- Export and Import Repository List: mirror the repository list across machines via a JSON file or a Raycast-synced snapshot
- Repository Health: optional menu bar overview of repositories that need attention
- Quick actions: open in editor, terminal, Finder, or on the remote host's website; copy paths and URLs; move repositories to the Trash
