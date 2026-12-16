import { Color, Icon, List } from "@raycast/api";
import { isExpectedRemoteState, summarizeCommands } from "../lib/filters";
import { hasUnpublishedBranch } from "../lib/ops";
import { protocolOf } from "../lib/remotes";
import type { SortOrder } from "../lib/sorting";
import { lastActivityOf } from "../lib/sorting";
import { totalChanges } from "../lib/status";
import { SYNC_WORDS, type SyncFailure } from "../lib/syncState";
import type {
  ConfigCommands,
  ForkInfo,
  OffloadedRepo,
  PlainFolder,
  RemoteCheckState,
  Repo,
  RepoEntry,
} from "../lib/types";
import { formatBytes, relativeTime, tildify } from "../lib/util";
import type { RepoIndexController } from "../hooks/useRepoIndex";
import { RepoActions } from "./RepoActions";

const CHECK_COLORS: Record<RemoteCheckState, Color> = {
  ok: Color.Green,
  mismatch: Color.Red,
  "no-origin": Color.Orange,
  "no-remotes": Color.Orange,
  unstructured: Color.Yellow,
  project: Color.Purple,
  unknown: Color.SecondaryText,
};

function repoAccessories(repo: Repo): List.Item.Accessory[] {
  const accessories: List.Item.Accessory[] = [];
  if (repo.error) {
    accessories.push({ icon: { source: Icon.XMarkCircle, tintColor: Color.Red }, tooltip: repo.error });
  }
  if (!repo.error && !isExpectedRemoteState(repo.remoteCheck.state)) {
    accessories.push({
      icon: { source: Icon.Warning, tintColor: CHECK_COLORS[repo.remoteCheck.state] },
      tooltip: repo.remoteCheck.message,
    });
  }
  if (repo.configCommands && !repo.configCommands.trusted) {
    accessories.push({
      icon: { source: Icon.Terminal, tintColor: Color.Orange },
      tooltip: `Git config runs commands: ${summarizeCommands(repo.configCommands.items)}`,
    });
  }
  if (repo.duplicateOf?.length) {
    accessories.push({
      icon: { source: Icon.CopyClipboard, tintColor: Color.Purple },
      tooltip: `Same origin as ${repo.duplicateOf.join(", ")}`,
    });
  }
  if (repo.fork) {
    accessories.push({ tag: { value: "fork", color: Color.Magenta }, tooltip: `Fork of ${repo.fork.url}` });
  }
  if (repo.fork?.behind && repo.fork.behind > 0) {
    accessories.push({
      tag: { value: `↓${repo.fork.behind} upstream`, color: Color.Orange },
      tooltip: `${repo.fork.behind} commits behind ${repo.fork.ref}`,
    });
  }
  const status = repo.status;
  if (status) {
    if (status.conflicted > 0) {
      accessories.push({ tag: { value: "conflicts", color: Color.Red }, tooltip: "Merge conflicts" });
    }
    const changes = totalChanges(status);
    if (changes > 0) {
      accessories.push({
        icon: { source: Icon.Pencil, tintColor: Color.Yellow },
        text: { value: String(changes), color: Color.Yellow },
        tooltip: `${status.staged} staged · ${status.unstaged} unstaged · ${status.untracked} untracked`,
      });
    }
    if (status.ahead > 0 || status.behind > 0) {
      const parts = [status.ahead > 0 ? `↑${status.ahead}` : "", status.behind > 0 ? `↓${status.behind}` : ""];
      accessories.push({
        tag: { value: parts.filter(Boolean).join(" "), color: Color.Orange },
        tooltip: `${status.ahead} ahead, ${status.behind} behind ${status.upstream ?? "upstream"}`,
      });
    }
    if (hasUnpublishedBranch(repo)) {
      accessories.push({ tag: { value: "unpublished", color: Color.Blue }, tooltip: "Branch not on origin yet" });
    }
    accessories.push({
      icon: Icon.Code,
      text: status.detached ? { value: "detached", color: Color.Red } : status.branch,
      tooltip: status.upstream ? `Tracking ${status.upstream}` : "No upstream configured",
    });
  }
  accessories.push({ text: repo.sizeBytes !== undefined ? formatBytes(repo.sizeBytes) : "—", tooltip: "Size on disk" });
  return accessories;
}

function offloadedAccessories(entry: OffloadedRepo): List.Item.Accessory[] {
  const accessories: List.Item.Accessory[] = [];
  if (entry.error) {
    accessories.push({ icon: { source: Icon.XMarkCircle, tintColor: Color.Red }, tooltip: entry.error });
  }
  accessories.push({ tag: { value: "offloaded", color: Color.Blue }, tooltip: "Local copy removed to save space" });
  if (entry.lastKnownSizeBytes !== undefined) {
    accessories.push({ text: `was ${formatBytes(entry.lastKnownSizeBytes)}`, tooltip: "Size before offloading" });
  }
  return accessories;
}

function folderAccessories(entry: PlainFolder): List.Item.Accessory[] {
  const accessories: List.Item.Accessory[] = [];
  if (entry.error) {
    accessories.push({ icon: { source: Icon.XMarkCircle, tintColor: Color.Red }, tooltip: entry.error });
  }
  accessories.push({ text: { value: "no git", color: Color.SecondaryText }, tooltip: "Project without git" });
  accessories.push({
    text: entry.sizeBytes !== undefined ? formatBytes(entry.sizeBytes) : "—",
    tooltip: "Size on disk",
  });
  return accessories;
}

function entryAccessories(entry: RepoEntry): List.Item.Accessory[] {
  if (entry.kind === "offloaded") return offloadedAccessories(entry);
  return entry.kind === "folder" ? folderAccessories(entry) : repoAccessories(entry);
}

/** Where an entry is, as shown in the detail panel: projects live outside the root, so they get their full path. */
function locationText(entry: RepoEntry): string {
  return entry.project ? tildify(entry.fullPath) : entry.relativePath;
}

function forkUpstreamText(fork: ForkInfo): string {
  if (!fork.ref) return "not fetched yet";
  if (fork.ahead === undefined || fork.behind === undefined) return fork.ref;
  return `${fork.ref} · ${fork.ahead} ahead · ${fork.behind} behind`;
}

/** What the repository's own config and hooks run, one row each, under a heading row saying whether it is trusted. */
function ConfigCommandRows({ commands }: { commands: ConfigCommands }) {
  const Meta = List.Item.Detail.Metadata;
  const hooks = commands.items.filter((item) => !commands.details.some((d) => d.startsWith(`${item}=`)));
  return (
    <>
      <Meta.Separator />
      <Meta.Label
        title="Git Config Runs"
        text={
          commands.trusted
            ? "trusted as it is now"
            : { value: "not trusted — check before you open it in a terminal", color: Color.Orange }
        }
      />
      {commands.details.map((detail) => {
        const at = detail.indexOf("=");
        return <Meta.Label key={detail} title={detail.slice(0, at)} text={detail.slice(at + 1) || "(empty)"} />;
      })}
      {hooks.map((item) => (
        <Meta.Label key={item} title={item} text={item.startsWith("hook ") ? "executable in .git/hooks" : ""} />
      ))}
    </>
  );
}

function RepoDetail({ entry, syncFailure }: { entry: RepoEntry; syncFailure?: SyncFailure }) {
  const Meta = List.Item.Detail.Metadata;
  if (entry.kind === "offloaded") {
    return (
      <List.Item.Detail
        metadata={
          <Meta>
            <Meta.TagList title="State">
              <Meta.TagList.Item text="Offloaded" color={Color.Blue} />
            </Meta.TagList>
            <Meta.Label title="Path" text={entry.relativePath} />
            <Meta.Label title="Origin" text={entry.originUrl || "—"} />
            {entry.branch && <Meta.Label title="Branch" text={entry.branch} />}
            {entry.offloadedAt && <Meta.Label title="Offloaded" text={relativeTime(entry.offloadedAt)} />}
            {entry.lastKnownSizeBytes !== undefined && (
              <Meta.Label title="Size Before" text={formatBytes(entry.lastKnownSizeBytes)} />
            )}
            {entry.error && <Meta.Label title="Error" text={entry.error} />}
          </Meta>
        }
      />
    );
  }
  if (entry.kind === "folder") {
    return (
      <List.Item.Detail
        metadata={
          <Meta>
            <Meta.TagList title="Category">
              <Meta.TagList.Item text="Project" color={Color.Purple} />
            </Meta.TagList>
            <Meta.Label title="Path" text={locationText(entry)} />
            <Meta.Label title="Git" text="none" />
            <Meta.Label title="Size" text={entry.sizeBytes !== undefined ? formatBytes(entry.sizeBytes) : "—"} />
            {entry.modifiedAt && <Meta.Label title="Modified" text={relativeTime(entry.modifiedAt)} />}
            {entry.error && <Meta.Label title="Error" text={entry.error} />}
          </Meta>
        }
      />
    );
  }
  const status = entry.status;
  const check = entry.remoteCheck;
  return (
    <List.Item.Detail
      metadata={
        <Meta>
          {entry.project ? (
            <Meta.TagList title="Category">
              <Meta.TagList.Item text="Project" color={Color.Purple} />
            </Meta.TagList>
          ) : (
            <Meta.TagList title="Origin Check">
              <Meta.TagList.Item text={check.state} color={CHECK_COLORS[check.state]} />
            </Meta.TagList>
          )}
          <Meta.Label title="Path" text={locationText(entry)} />
          {status && (
            <>
              <Meta.Label title="Branch" text={status.detached ? "detached HEAD" : status.branch} />
              <Meta.Label title="Upstream" text={status.upstream ?? "—"} />
              <Meta.Label
                title="Sync"
                text={
                  status.ahead === 0 && status.behind === 0
                    ? "in sync"
                    : `${status.ahead} ahead · ${status.behind} behind`
                }
              />
              <Meta.Label
                title="Changes"
                text={`${status.staged} staged · ${status.unstaged} unstaged · ${status.untracked} untracked`}
              />
              {status.stashes > 0 && <Meta.Label title="Stashes" text={String(status.stashes)} />}
            </>
          )}
          {syncFailure && (
            <Meta.Label
              title={`Last ${SYNC_WORDS[syncFailure.op].title}`}
              text={{
                value: `failed ${relativeTime(new Date(syncFailure.at).toISOString())}: ${syncFailure.error}`,
                color: Color.Red,
              }}
            />
          )}
          <Meta.Label title="Size" text={entry.sizeBytes !== undefined ? formatBytes(entry.sizeBytes) : "—"} />
          {entry.lastCommitAt && <Meta.Label title="Last Commit" text={relativeTime(entry.lastCommitAt)} />}
          {entry.headMovedAt && <Meta.Label title="HEAD Moved" text={relativeTime(entry.headMovedAt)} />}
          {entry.fork && (
            <>
              <Meta.Label title="Fork Of" text={entry.fork.relativePath ?? entry.fork.url} />
              <Meta.Label title="Upstream Sync" text={forkUpstreamText(entry.fork)} />
            </>
          )}
          <Meta.Separator />
          {entry.remotes.length === 0 && <Meta.Label title="Remotes" text="none" />}
          {entry.remotes.map((remote) => (
            <Meta.Label
              key={remote.name}
              title={`${remote.name} (${protocolOf(remote.fetchUrl) ?? "?"})`}
              text={remote.fetchUrl}
            />
          ))}
          {check.state !== "ok" && check.expectedUrl && (
            <>
              <Meta.Separator />
              <Meta.Label title="Expected Origin" text={check.expectedUrl} />
            </>
          )}
          {entry.duplicateOf?.length ? <Meta.Label title="Duplicates" text={entry.duplicateOf.join(", ")} /> : null}
          {entry.error && <Meta.Label title="Error" text={entry.error} />}
          {entry.configCommands && <ConfigCommandRows commands={entry.configCommands} />}
        </Meta>
      }
    />
  );
}

/** First in line: a failed fetch or pull is what the "Sync Failures" filter and the progress row point at. */
function syncFailureAccessory(failure: SyncFailure): List.Item.Accessory {
  const { title } = SYNC_WORDS[failure.op];
  return { tag: { value: `${title} Failed`, color: Color.Red }, tooltip: failure.error };
}

/** Leading accessory for the "Last Activity" order, so the order explains itself. */
function activityAccessory(entry: RepoEntry): List.Item.Accessory {
  const activity = lastActivityOf(entry);
  return {
    icon: Icon.Clock,
    text: activity ? relativeTime(activity) : "—",
    tooltip:
      entry.kind === "offloaded"
        ? "Offloaded"
        : entry.kind === "folder"
          ? "Last change inside the folder"
          : "Last activity (commit, checkout, pull, …)",
  };
}

export function RepoListItem(props: {
  entry: RepoEntry;
  /** The entry's last fetch or pull, when it failed. */
  syncFailure?: SyncFailure;
  /**
   * Listed without its host/owner section (search results, flat orders), so the group moves next to
   * the name. Never for projects, which share a single group.
   */
  flat: boolean;
  ctl: RepoIndexController;
  showDetail: boolean;
  setShowDetail: (value: boolean) => void;
  sortOrder: SortOrder;
  setSortOrder: (order: SortOrder) => void;
}) {
  const { entry, syncFailure, flat, ctl, showDetail, sortOrder } = props;
  const accessories = syncFailure
    ? [syncFailureAccessory(syncFailure), ...entryAccessories(entry)]
    : entryAccessories(entry);
  const icon =
    entry.kind === "offloaded"
      ? { source: Icon.Cloud, tintColor: Color.Blue }
      : entry.error
        ? { source: Icon.Folder, tintColor: Color.Red }
        : entry.project
          ? { source: Icon.Folder, tintColor: Color.Purple }
          : Icon.Folder;
  return (
    <List.Item
      // A project's relativePath is only its name, which a folder directly under the root could share.
      id={entry.fullPath}
      icon={icon}
      title={entry.name}
      subtitle={flat ? entry.group : undefined}
      accessories={
        showDetail ? undefined : sortOrder === "activity" ? [activityAccessory(entry), ...accessories] : accessories
      }
      detail={showDetail ? <RepoDetail entry={entry} syncFailure={syncFailure} /> : undefined}
      actions={<RepoActions {...props} ctl={ctl} />}
    />
  );
}
