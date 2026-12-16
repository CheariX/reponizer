import {
  Action,
  ActionPanel,
  Alert,
  Icon,
  Keyboard,
  LaunchType,
  Toast,
  closeMainWindow,
  confirmAlert,
  launchCommand,
  open,
  openExtensionPreferences,
  showToast,
  trash,
  useNavigation,
} from "@raycast/api";
import type { RepoIndexController } from "../hooks/useRepoIndex";
import { getConfig, type PrimaryAction } from "../lib/config";
import { setTrusted } from "../lib/configCommands";
import { hostOf, summarizeCommands } from "../lib/filters";
import { pushToOrigin, syncForkRepo, upstreamCandidates } from "../lib/fork";
import { git } from "../lib/git";
import { OffloadBlockedError, offloadRepo, restoreOffloaded } from "../lib/offload";
import {
  OpResult,
  fetchRepo,
  pullRepo,
  pruneEmptyParents,
  pushRepo,
  pushStateOf,
  relocateRepo,
  runOnRepos,
} from "../lib/ops";
import { isRunning, launchSync, readSyncRun, recordSyncResults, SYNC_WORDS, type SyncOp } from "../lib/syncState";
import {
  convertProtocol,
  expectedOriginFor,
  hostWebUrl,
  originUrlOf,
  protocolOf,
  relativePathForUrl,
  webUrlFor,
} from "../lib/remotes";
import type { SortOrder } from "../lib/sorting";
import { PROJECT_SORT_ORDERS, SORT_ORDERS } from "../lib/sorting";
import { openInTerminal } from "../lib/terminal";
import type { OffloadedRepo, Protocol, Repo, RepoEntry } from "../lib/types";
import { describeTransition, errorMessage, formatBytes, tildify } from "../lib/util";
import { CreateProjectForm } from "./CreateProjectForm";
import { CreateRepoForm } from "./CreateRepoForm";
import { PUSH_SHORTCUT, PushView } from "./PushView";
import { OperationFailure, bulkOutcome, withToast } from "./withToast";
import { ForkView } from "./ForkView";
import { RemoteForm, RemotesView } from "./RemotesView";

interface ActionContext {
  entry: RepoEntry;
  ctl: RepoIndexController;
  showDetail: boolean;
  setShowDetail: (value: boolean) => void;
  sortOrder: SortOrder;
  setSortOrder: (order: SortOrder) => void;
}

const PRIMARY_SHORTCUT: Keyboard.Shortcut = { modifiers: [], key: "return" };
const SECONDARY_SHORTCUT: Keyboard.Shortcut = { modifiers: ["cmd"], key: "return" };

/** The open actions' own shortcuts, for when they are neither primary (↵) nor secondary (⌘↵). */
const OPEN_SHORTCUTS: Record<PrimaryAction, Keyboard.Shortcut | undefined> = {
  editor: undefined, // the editor is always ↵ or ⌘↵ where it exists
  finder: { modifiers: ["cmd", "shift"], key: "return" },
  terminal: { modifiers: ["cmd"], key: "t" },
  details: { modifiers: ["cmd"], key: "i" },
  remote: { modifiers: ["cmd", "shift"], key: "b" },
};

/** The order of the Open section after the primary and secondary actions; details live in the Info section. */
const OPEN_ORDER: readonly PrimaryAction[] = ["editor", "finder", "terminal", "remote"];

function webUrlOf(entry: RepoEntry): string | undefined {
  const originUrl = originUrlOf(entry);
  return originUrl ? webUrlFor(originUrl) : undefined;
}

function isAvailable(action: PrimaryAction, entry: RepoEntry): boolean {
  // Only a placeholder has nothing to open in an editor or terminal.
  if (action === "editor" || action === "terminal") return entry.kind !== "offloaded";
  if (action === "remote") return !!webUrlOf(entry);
  return true;
}

/**
 * The action on ↵ for this entry: the preference where the entry offers it, else the editor, else Finder.
 * Raycast runs the first action of the panel on ↵, Tinycast also on a click.
 */
function primaryActionOf(entry: RepoEntry): PrimaryAction {
  const preferred = getConfig().primaryAction;
  if (isAvailable(preferred, entry)) return preferred;
  return isAvailable("editor", entry) ? "editor" : "finder";
}

function OpenActions({ entry, showDetail, setShowDetail }: ActionContext) {
  const config = getConfig();
  const webUrl = webUrlOf(entry);
  const primary = primaryActionOf(entry);
  // ⌘↵ opens the editor, or shows the folder in Finder while the editor is on ↵.
  const secondary = (["editor", "finder"] as const).find((action) => action !== primary && isAvailable(action, entry));

  const render = (action: PrimaryAction) => {
    if (!isAvailable(action, entry)) return null;
    // Raycast shows ↵/⌘↵ on the first two actions implicitly, Tinycast neither label nor ⌘↵
    const shortcut =
      action === primary ? PRIMARY_SHORTCUT : action === secondary ? SECONDARY_SHORTCUT : OPEN_SHORTCUTS[action];
    switch (action) {
      case "editor":
        return (
          <Action.Open
            key={action}
            title="Open in Editor"
            icon={Icon.Code}
            target={entry.fullPath}
            application={config.editorApp}
            shortcut={shortcut}
          />
        );
      case "finder":
        return <Action.ShowInFinder key={action} path={entry.fullPath} shortcut={shortcut} />;
      case "terminal":
        return (
          <Action
            key={action}
            title="Open in Terminal"
            icon={Icon.Terminal}
            shortcut={shortcut}
            onAction={async () => {
              try {
                await openInTerminal(config.terminalApp, entry.fullPath, entry.name);
                await closeMainWindow();
              } catch (error) {
                await showToast({
                  style: Toast.Style.Failure,
                  title: "Could Not Open Terminal",
                  message: errorMessage(error),
                });
              }
            }}
          />
        );
      case "details":
        // Only shows: as primary it runs on every click, and a toggle would hide the details again on the next row.
        return (
          <Action
            key={action}
            title="Show Details"
            icon={Icon.Sidebar}
            shortcut={shortcut}
            onAction={() => !showDetail && setShowDetail(true)}
          />
        );
      case "remote":
        return <Action.OpenInBrowser key={action} title="Open on Remote Host" url={webUrl!} shortcut={shortcut} />;
    }
  };

  const order = [primary, ...(secondary ? [secondary] : []), ...OPEN_ORDER];
  return <ActionPanel.Section title="Open">{[...new Set(order)].map(render)}</ActionPanel.Section>;
}

function CopyActions({ entry, showDetail, setShowDetail, sortOrder, setSortOrder }: ActionContext) {
  const originUrl = originUrlOf(entry);
  // With details on ↵, the primary action shows them; this one is left to hide them.
  const showToggle = showDetail || primaryActionOf(entry) !== "details";
  return (
    <ActionPanel.Section title="Info">
      {showToggle && (
        <Action
          title={showDetail ? "Hide Details" : "Show Details"}
          icon={Icon.Sidebar}
          shortcut={OPEN_SHORTCUTS.details}
          onAction={() => setShowDetail(!showDetail)}
        />
      )}
      <ActionPanel.Submenu title="Sort by" icon={Icon.Switch} shortcut={{ modifiers: ["opt", "cmd"], key: "s" }}>
        {(entry.project ? PROJECT_SORT_ORDERS : SORT_ORDERS).map((order) => (
          <Action
            key={order.value}
            title={order.title}
            icon={order.value === sortOrder ? Icon.Checkmark : Icon.Circle}
            onAction={() => setSortOrder(order.value)}
          />
        ))}
      </ActionPanel.Submenu>
      <Action.CopyToClipboard title="Copy Path" content={entry.fullPath} shortcut={Keyboard.Shortcut.Common.Copy} />
      {originUrl && (
        <Action.CopyToClipboard
          title="Copy Origin URL"
          content={originUrl}
          shortcut={{ modifiers: ["cmd", "shift"], key: "u" }}
        />
      )}
    </ActionPanel.Section>
  );
}

/**
 * Fetch All and Pull All run in their own command in the background, so they go on when the launcher
 * hides (as it does while an SSH request is approved in 1Password's menu bar); the list shows their
 * progress on top.
 */
function startSync(op: SyncOp) {
  return async () => {
    const { title } = SYNC_WORDS[op];
    if (isRunning(readSyncRun())) {
      await showToast({ style: Toast.Style.Failure, title: "Fetch All or Pull All Is Already Running" });
      return;
    }
    try {
      await launchSync(op);
    } catch (error) {
      await showToast({
        style: Toast.Style.Failure,
        title: `Could Not Start ${title} All`,
        message: errorMessage(error),
      });
    }
  };
}

/** Run `op` across every healthy repo the selector keeps (projects are local work, never synced), with a progress toast and one refresh. */
function bulkAction(
  ctl: RepoIndexController,
  title: string,
  op: (repo: Repo) => Promise<OpResult>,
  select: (repo: Repo) => boolean = () => true,
) {
  return () =>
    withToast(title, async (toast) => {
      const repos = (ctl.index?.entries ?? []).filter(
        (entry): entry is Repo => entry.kind === "repo" && !entry.error && !entry.project && select(entry),
      );
      if (repos.length === 0) return "Nothing to do";
      const results = await runOnRepos(repos, op, getConfig().networkConcurrency, {
        onResult: (_result, done, total) => {
          toast.message = `${done}/${total}`;
        },
      });
      await ctl.refreshEntries(repos.map((r) => r.fullPath));
      return bulkOutcome(results);
    });
}

function FolderActions({ entry, ctl }: ActionContext) {
  if (entry.kind !== "folder" || entry.error) return null;
  const initialize = () =>
    withToast(`Initializing ${entry.name}…`, async () => {
      // git init only adds .git: the folder's files stay as they are, untracked.
      await git(entry.fullPath, ["init"]);
      await ctl.reconcile(entry.fullPath);
      return "Git repository initialized";
    });
  return (
    <ActionPanel.Section title="Git">
      <Action title="Initialize Git Repository" icon={Icon.Plus} onAction={initialize} />
    </ActionPanel.Section>
  );
}

/** Trusting what a repository's own git config and hooks run, as it is now; any change revokes it. */
function ConfigCommandActions({ entry, ctl }: ActionContext) {
  if (entry.kind !== "repo" || !entry.configCommands) return null;
  const commands = entry.configCommands;
  const trust = async () => {
    const confirmed = await confirmAlert({
      title: "Trust What This Repository's Git Config Runs?",
      message: `${summarizeCommands(commands.items, 4)}\n\nAny change makes it untrusted again.`,
      primaryAction: { title: "Trust" },
    });
    if (!confirmed) return;
    await withToast("Trusting git config…", async () => {
      setTrusted(entry.fullPath, commands.fingerprint);
      await ctl.reconcile(entry.fullPath);
      return "Git config trusted";
    });
  };
  const revoke = () =>
    withToast("Revoking trust…", async () => {
      setTrusted(entry.fullPath, undefined);
      await ctl.reconcile(entry.fullPath);
      return "Git config no longer trusted";
    });
  return (
    <ActionPanel.Section title="Git Config">
      {commands.trusted ? (
        <Action title="Stop Trusting Git Config" icon={Icon.XMarkCircle} onAction={revoke} />
      ) : (
        commands.fingerprint && <Action title="Trust Git Config" icon={Icon.CheckCircle} onAction={trust} />
      )}
      <Action.CopyToClipboard
        title="Copy Git Config Commands"
        content={[...commands.details, ...commands.items.filter((item) => item.startsWith("hook "))].join("\n")}
      />
    </ActionPanel.Section>
  );
}

function SyncActions({ entry, ctl }: ActionContext) {
  if (entry.kind !== "repo" || entry.error) return null;
  // A project without remotes has nothing to sync with.
  if (entry.project && entry.remotes.length === 0) return null;
  const repo = entry;

  const fetchOne = () =>
    withToast(`Fetching ${repo.name}…`, async () => {
      const result = await fetchRepo(repo);
      recordSyncResults("fetch", [result]);
      if (!result.ok) throw new Error(result.error);
      await ctl.reconcile(repo.fullPath);
      return result.skipped ? `Skipped: ${result.skipped}` : "Fetched";
    });

  const pullOne = () =>
    withToast(`Pulling ${repo.name}…`, async () => {
      const result = await pullRepo(repo);
      recordSyncResults("pull", [result]);
      if (!result.ok) throw new Error(result.error);
      await ctl.reconcile(repo.fullPath);
      return result.skipped ? `Skipped: ${result.skipped}` : "Pulled (fast-forward)";
    });

  const branch = repo.status?.branch ?? "HEAD";
  const pushState = pushStateOf(repo);
  // The bulk runs sync the repositories, never projects: Search Projects leaves them out.
  const offerBulk = !repo.project;

  const pushOne = () =>
    withToast(`Pushing ${repo.name}…`, async () => {
      // A blocked push still answers ⌘S, with the reason instead of a git call.
      if (pushState?.kind === "blocked") throw new Error(`Not pushed: ${pushState.reason}`);
      const result = await pushRepo(repo);
      if (!result.ok) throw new Error(result.error);
      await ctl.reconcile(repo.fullPath);
      if (result.skipped) return `Skipped: ${result.skipped}`;
      return pushState?.kind === "push" ? `Pushed ↑${pushState.ahead} to origin/${branch}` : "Pushed";
    });

  const publish = async () => {
    const confirmed = await confirmAlert({
      title: "Publish Branch to Origin",
      message: describeTransition(branch, repo.origin?.fetchUrl ?? "—"),
      primaryAction: { title: "Publish" },
    });
    if (!confirmed) return;
    await withToast(`Publishing ${branch}…`, async () => {
      const result = await pushRepo(repo);
      if (!result.ok) throw new Error(result.error);
      await ctl.reconcile(repo.fullPath);
      return `Tracking origin/${branch}`;
    });
  };

  return (
    <ActionPanel.Section title="Sync">
      <Action title="Fetch" icon={Icon.ArrowDown} shortcut={{ modifiers: ["opt"], key: "f" }} onAction={fetchOne} />
      <Action
        title="Pull (Fast-Forward)"
        icon={Icon.Download}
        shortcut={{ modifiers: ["opt"], key: "p" }}
        onAction={pullOne}
      />
      {pushState?.kind === "publish" ? (
        <Action title="Publish Branch" icon={Icon.Upload} shortcut={PUSH_SHORTCUT} onAction={publish} />
      ) : (
        pushState && <Action title="Push" icon={Icon.Upload} shortcut={PUSH_SHORTCUT} onAction={pushOne} />
      )}
      {offerBulk && (
        <Action
          title="Fetch All"
          icon={Icon.ArrowDown}
          shortcut={{ modifiers: ["opt", "shift"], key: "f" }}
          onAction={startSync("fetch")}
        />
      )}
      {offerBulk && (
        <Action
          title="Pull All"
          icon={Icon.Download}
          shortcut={{ modifiers: ["opt", "shift"], key: "p" }}
          onAction={startSync("pull")}
        />
      )}
      {offerBulk && (
        <Action.Push
          title="Push All…"
          icon={Icon.Upload}
          // ⌘⇧S is Raycast's Common.Duplicate, but nothing here duplicates: it pairs with Push's ⌘S.
          // eslint-disable-next-line @raycast/prefer-common-shortcut
          shortcut={{ modifiers: ["cmd", "shift"], key: "s" }}
          target={<PushView ctl={ctl} />}
        />
      )}
    </ActionPanel.Section>
  );
}

function ForkActions({ entry, ctl }: ActionContext) {
  if (entry.kind !== "repo" || entry.error || entry.project) return null;
  const repo = entry;
  const config = getConfig();
  const fork = repo.fork;

  const syncOne = () =>
    withToast(`Syncing ${repo.name} from upstream…`, async () => {
      const result = await syncForkRepo(repo);
      if (!result.ok) throw new Error(result.error);
      await ctl.reconcile(repo.fullPath);
      return result.skipped ? `Skipped: ${result.skipped}` : "Fast-forwarded onto upstream";
    });

  const push = async () => {
    const confirmed = await confirmAlert({
      title: "Push All Branches and Tags to Origin",
      message: describeTransition(repo.relativePath, repo.origin?.fetchUrl ?? "—"),
      primaryAction: { title: "Push" },
    });
    if (!confirmed) return;
    await withToast(`Pushing ${repo.name}…`, async () => {
      try {
        await pushToOrigin(repo);
      } catch (error) {
        // Most likely the repository does not exist on the host yet.
        const hostUrl = repo.origin && hostWebUrl(repo.origin.fetchUrl);
        throw new OperationFailure(
          errorMessage(error),
          hostUrl ? { title: "Open Host in Browser", onAction: () => open(hostUrl) } : undefined,
        );
      }
      await ctl.reconcile(repo.fullPath);
      return "Pushed";
    });
  };

  const upstreamWebUrl = fork && webUrlFor(fork.url);

  return (
    <ActionPanel.Section title="Fork">
      <Action.Push
        title="Fork to…"
        icon={Icon.NewDocument}
        shortcut={{ modifiers: ["cmd", "shift"], key: "f" }}
        target={<ForkView repo={repo} ctl={ctl} />}
      />
      {fork && (
        <Action
          title="Sync from Upstream"
          icon={Icon.ArrowClockwise}
          shortcut={{ modifiers: ["opt"], key: "u" }}
          onAction={syncOne}
        />
      )}
      {fork && (
        <Action
          title="Sync All Forks from Upstream"
          icon={Icon.ArrowClockwise}
          shortcut={{ modifiers: ["opt", "shift"], key: "u" }}
          onAction={bulkAction(ctl, "Syncing all forks…", syncForkRepo, (candidate) => !!candidate.fork)}
        />
      )}
      {!fork && (
        <Action.Push
          title="Add Upstream Remote"
          icon={Icon.Link}
          target={
            <RemoteForm
              repoPath={repo.fullPath}
              initialName={config.upstreamRemoteName}
              initialUrl={upstreamCandidates(repo, ctl.index?.entries ?? [])[0]}
              onDone={() => ctl.reconcile(repo.fullPath)}
            />
          }
        />
      )}
      {fork && repo.origin && <Action title="Push to Origin" icon={Icon.Upload} onAction={push} />}
      {upstreamWebUrl && <Action.OpenInBrowser title="Open Upstream on Remote Host" url={upstreamWebUrl} />}
      {fork && <Action.CopyToClipboard title="Copy Upstream URL" content={fork.url} />}
    </ActionPanel.Section>
  );
}

function RemoteActions({ entry, ctl }: ActionContext) {
  if (entry.kind !== "repo" || entry.error) return null;
  const repo = entry;
  const config = getConfig();
  const check = repo.remoteCheck;

  // When fixing a wrong origin, keep the protocol the user already had on it.
  const currentProtocol: Protocol = repo.origin && protocolOf(repo.origin.fetchUrl) === "https" ? "https" : "ssh";
  // A project's location implies no origin, even when its name happens to read like a host.
  const fixUrl = repo.project
    ? undefined
    : expectedOriginFor(repo.relativePath, repo.origin ? currentProtocol : config.defaultProtocol);
  // A project with an origin is ready to move among the repositories, just like a misplaced repo.
  const canRelocate = (check.state === "mismatch" || check.state === "project") && !!repo.origin;

  const fixOrigin = async () => {
    if (!fixUrl) return;
    const isAdd = !repo.origin;
    const confirmed = await confirmAlert({
      title: isAdd ? "Add Origin Remote" : "Fix Origin Remote",
      message: isAdd ? fixUrl : describeTransition(repo.origin?.fetchUrl ?? "—", fixUrl),
      primaryAction: { title: isAdd ? "Add Origin" : "Fix Origin" },
    });
    if (!confirmed) return;
    await withToast(isAdd ? "Adding origin…" : "Fixing origin…", async () => {
      await git(repo.fullPath, isAdd ? ["remote", "add", "origin", fixUrl] : ["remote", "set-url", "origin", fixUrl]);
      await ctl.reconcile(repo.fullPath);
      return fixUrl;
    });
  };

  const relocate = async () => {
    if (!repo.origin) return;
    const targetRel = relativePathForUrl(repo.origin.fetchUrl);
    if (!targetRel) return;
    const confirmed = await confirmAlert({
      title: "Move Folder to Match Origin",
      message: describeTransition(repo.project ? tildify(repo.fullPath) : repo.relativePath, targetRel),
      primaryAction: { title: "Move Folder" },
    });
    if (!confirmed) return;
    await withToast("Relocating…", async () => {
      const newPath = await relocateRepo(config.root, repo, targetRel);
      await ctl.reconcile(repo.fullPath);
      await ctl.reconcile(newPath);
      return targetRel;
    });
  };

  const switchProtocol = async (to: Protocol) => {
    if (!repo.origin) return;
    const converted = convertProtocol(repo.origin.fetchUrl, to);
    if (!converted) return;
    await withToast(`Switching origin to ${to.toUpperCase()}…`, async () => {
      await git(repo.fullPath, ["remote", "set-url", "origin", converted]);
      await ctl.reconcile(repo.fullPath);
      return converted;
    });
  };

  const otherProtocol: Protocol = currentProtocol === "ssh" ? "https" : "ssh";

  return (
    <ActionPanel.Section title="Remotes">
      <Action.Push
        title="Manage Remotes"
        icon={Icon.Globe}
        shortcut={{ modifiers: ["cmd", "shift"], key: "r" }}
        target={<RemotesView repo={repo} onChanged={() => ctl.reconcile(repo.fullPath)} />}
      />
      {(check.state === "mismatch" || check.state === "no-origin" || check.state === "no-remotes") && fixUrl && (
        <Action
          title={repo.origin ? "Fix Origin to Match Location" : "Add Origin from Location"}
          icon={Icon.Wand}
          shortcut={{ modifiers: ["cmd", "shift"], key: "x" }}
          onAction={fixOrigin}
        />
      )}
      {canRelocate && (
        <Action
          title="Relocate Folder to Match Origin"
          icon={Icon.ArrowRight}
          shortcut={{ modifiers: ["cmd", "shift"], key: "m" }}
          onAction={relocate}
        />
      )}
      {repo.origin && (
        <Action
          title={`Switch Origin to ${otherProtocol.toUpperCase()}`}
          icon={Icon.Switch}
          shortcut={{ modifiers: ["cmd", "opt"], key: "p" }}
          onAction={() => switchProtocol(otherProtocol)}
        />
      )}
    </ActionPanel.Section>
  );
}

function StorageActions({ entry, ctl }: ActionContext) {
  const offload = async () => {
    if (entry.kind !== "repo") return;
    const confirmed = await confirmAlert({
      title: "Offload Local Copy",
      message:
        "Reponizer verifies that every branch, change, and stash is pushed, then moves the working copy to the Trash. " +
        "A placeholder with the origin URL stays behind so the repo can be re-downloaded anytime.",
      primaryAction: { title: "Offload", style: Alert.ActionStyle.Destructive },
    });
    if (!confirmed) return;
    await withToast(`Offloading ${entry.name}…`, async (toast) => {
      toast.message = "Verifying everything is pushed…";
      let warning: string | undefined;
      try {
        warning = await offloadRepo(entry);
      } catch (error) {
        if (error instanceof OffloadBlockedError) {
          throw new Error(error.problems.join(" · "));
        }
        throw error;
      }
      await ctl.reconcile(entry.fullPath);
      if (warning) return warning;
      return entry.sizeBytes !== undefined ? `Freed ${formatBytes(entry.sizeBytes)}` : "Local copy removed";
    });
  };

  const restore = async (offloaded: OffloadedRepo) => {
    await withToast(`Restoring ${offloaded.name}…`, async (toast) => {
      toast.message = "Cloning from origin…";
      await restoreOffloaded(offloaded);
      await ctl.reconcile(offloaded.fullPath);
      return "Local copy restored";
    });
  };

  const moveToTrash = async () => {
    const isPlaceholder = entry.kind === "offloaded";
    const confirmed = await confirmAlert({
      title: isPlaceholder
        ? "Delete Offloaded Placeholder"
        : entry.project
          ? "Move Project to Trash"
          : "Move Repository to Trash",
      message: isPlaceholder
        ? `The placeholder for ${entry.relativePath} will be deleted. The remote repository is not touched.`
        : entry.project
          ? `${entry.name} will be moved to the Trash with everything in it.`
          : `${entry.relativePath} will be moved to the Trash, including any uncommitted or unpushed work.`,
      primaryAction: { title: "Move to Trash", style: Alert.ActionStyle.Destructive },
    });
    if (!confirmed) return;
    await withToast(`Trashing ${entry.name}…`, async () => {
      await trash(entry.fullPath);
      await pruneEmptyParents(getConfig().root, entry.fullPath);
      await ctl.reconcile(entry.fullPath);
      return "Moved to Trash";
    });
  };

  return (
    <ActionPanel.Section title="Storage">
      {entry.kind === "repo" && !entry.error && !entry.project && entry.origin && (
        <Action
          title="Offload Local Copy"
          icon={Icon.Cloud}
          shortcut={{ modifiers: ["ctrl", "opt"], key: "o" }}
          onAction={offload}
        />
      )}
      {entry.kind === "offloaded" && !entry.error && (
        <Action
          title="Restore Local Copy"
          icon={Icon.Download}
          shortcut={{ modifiers: ["ctrl", "shift"], key: "r" }}
          onAction={() => restore(entry)}
        />
      )}
      <Action
        title={entry.kind === "offloaded" ? "Delete Placeholder" : "Move to Trash"}
        icon={Icon.Trash}
        style={Action.Style.Destructive}
        shortcut={Keyboard.Shortcut.Common.Remove}
        onAction={moveToTrash}
      />
    </ActionPanel.Section>
  );
}

function IndexActions({ entry, ctl }: ActionContext) {
  const { pop } = useNavigation();
  const onCreated = async (fullPath: string) => {
    await ctl.reconcile(fullPath);
    pop();
  };
  // Only projects are listed in Search Projects, so the entry tells which list the actions are in.
  const inProjects = !!entry.project;
  return (
    <ActionPanel.Section title="Index">
      {inProjects ? (
        <Action.Push
          title="Create Project"
          icon={Icon.Plus}
          shortcut={Keyboard.Shortcut.Common.New}
          target={
            <CreateProjectForm
              entries={ctl.index?.entries ?? []}
              navigationTitle="Create Project"
              onCreated={onCreated}
            />
          }
        />
      ) : (
        <Action.Push
          title="Create Repository"
          icon={Icon.Plus}
          shortcut={Keyboard.Shortcut.Common.New}
          target={
            <CreateRepoForm
              entries={ctl.index?.entries ?? []}
              sourceHost={hostOf(entry) || undefined}
              navigationTitle="Create Repository"
              onCreated={onCreated}
            />
          }
        />
      )}
      <Action
        title="Refresh"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={() => ctl.refresh()}
      />
      <Action
        title="Refresh with Sizes"
        icon={Icon.HardDrive}
        shortcut={{ modifiers: ["opt", "cmd"], key: "r" }}
        onAction={() => ctl.refresh({ recomputeSizes: true })}
      />
      {/* The export leaves projects out, and the import makes none. */}
      {!inProjects && (
        <Action
          title="Export Repository List"
          icon={Icon.Upload}
          onAction={() => launchCommand({ name: "export-repos", type: LaunchType.UserInitiated })}
        />
      )}
      {!inProjects && (
        <Action
          title="Import Repository List"
          icon={Icon.Download}
          onAction={() => launchCommand({ name: "import-repos", type: LaunchType.UserInitiated })}
        />
      )}
      <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
    </ActionPanel.Section>
  );
}

export function RepoActions(props: ActionContext) {
  return (
    <ActionPanel title={props.entry.relativePath}>
      <OpenActions {...props} />
      <CopyActions {...props} />
      <FolderActions {...props} />
      <SyncActions {...props} />
      <RemoteActions {...props} />
      <ConfigCommandActions {...props} />
      <ForkActions {...props} />
      <StorageActions {...props} />
      <IndexActions {...props} />
    </ActionPanel>
  );
}
