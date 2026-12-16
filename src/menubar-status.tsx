import {
  Color,
  Icon,
  type Image,
  LaunchType,
  MenuBarExtra,
  getPreferenceValues,
  launchCommand,
  open,
} from "@raycast/api";
import { useMemo, useState } from "react";
import { readCachedIndex, rebuildIndex } from "./lib/cache";
import { getConfig } from "./lib/config";
import { type Filter, attentionReasons } from "./lib/filters";
import { pushStateOf } from "./lib/ops";
import { trackedChanges } from "./lib/status";
import { readSyncFailures } from "./lib/syncState";
import type { RepoEntry } from "./lib/types";
import { pluralize, relativeTime } from "./lib/util";

const MAX_ITEMS = 12;

interface SectionItem {
  entry: RepoEntry;
  subtitle: string;
}

/**
 * One section of the menu: its repositories (at most MAX_ITEMS) and an item that opens the list on the
 * matching filter. A function rather than a component, so the menu gets plain MenuBarExtra elements.
 */
function renderSection(
  title: string,
  items: SectionItem[],
  icon: Image.ImageLike,
  filter: Filter,
  editorApp: ReturnType<typeof getConfig>["editorApp"],
) {
  if (items.length === 0) return null;
  return (
    <MenuBarExtra.Section title={`${title} (${items.length})`}>
      {items.slice(0, MAX_ITEMS).map(({ entry, subtitle }) => (
        <MenuBarExtra.Item
          key={entry.fullPath}
          title={entry.relativePath}
          subtitle={subtitle}
          icon={icon}
          onAction={() => open(entry.fullPath, editorApp)}
        />
      ))}
      {items.length > MAX_ITEMS && <MenuBarExtra.Item title={`… and ${items.length - MAX_ITEMS} more`} />}
      <MenuBarExtra.Item
        title={`Show ${title} in Reponizer`}
        icon={Icon.List}
        onAction={() => launchCommand({ name: "search-repos", type: LaunchType.UserInitiated, context: { filter } })}
      />
    </MenuBarExtra.Section>
  );
}

export default function Command() {
  const config = getConfig();
  const sections = getPreferenceValues<Preferences.MenubarStatus>();
  const [index, setIndex] = useState(() => readCachedIndex(config.root));
  const [isLoading, setIsLoading] = useState(false);

  const problems = useMemo(() => {
    if (!index || !sections.showAttention) return [];
    const syncFailures = readSyncFailures();
    return index.entries.flatMap((entry) => {
      const reasons = attentionReasons(entry, syncFailures[entry.fullPath]);
      return reasons.length > 0 ? [{ entry, subtitle: reasons[0] }] : [];
    });
  }, [index, sections.showAttention]);

  // Hints beside the problems, not problems themselves: work on tracked files that waits for its commit
  // (untracked files alone are often local config or junk), and committed work that waits for its push.
  // Projects stay out of both, as in the list their "Show … in Reponizer" items open.
  const uncommitted = useMemo(() => {
    if (!index || !sections.showUncommitted) return [];
    return index.entries.flatMap((entry) => {
      const changes = entry.kind === "repo" && !entry.project && entry.status ? trackedChanges(entry.status) : 0;
      return changes > 0 ? [{ entry, subtitle: pluralize(changes, "change") }] : [];
    });
  }, [index, sections.showUncommitted]);

  const unpushed = useMemo(() => {
    if (!index || !sections.showUnpushed) return [];
    return index.entries.flatMap((entry) => {
      const state = entry.kind === "repo" && !entry.project ? pushStateOf(entry) : undefined;
      if (state?.kind === "push") return [{ entry, subtitle: `↑${state.ahead}` }];
      if (state?.kind === "publish") return [{ entry, subtitle: "Unpublished branch" }];
      return [];
    });
  }, [index, sections.showUnpushed]);

  const rescan = async () => {
    setIsLoading(true);
    try {
      setIndex(await rebuildIndex(config.root, config.maxDepth, config.defaultProtocol, { reuseSizesFrom: index }));
    } finally {
      setIsLoading(false);
    }
  };

  const icon =
    problems.length > 0
      ? { source: Icon.Folder, tintColor: Color.Orange }
      : { source: Icon.Folder, tintColor: Color.PrimaryText };

  return (
    <MenuBarExtra
      icon={icon}
      title={problems.length > 0 ? String(problems.length) : undefined}
      tooltip="Reponizer — repository health"
      isLoading={isLoading}
    >
      {!index && <MenuBarExtra.Item title="No scan yet — open Reponizer once" icon={Icon.Info} />}
      {index && sections.showAttention && problems.length === 0 && (
        <MenuBarExtra.Item title="All repositories healthy" icon={Icon.CheckCircle} />
      )}
      {renderSection(
        "Needs Attention",
        problems,
        { source: Icon.Warning, tintColor: Color.Orange },
        "attention",
        config.editorApp,
      )}
      {renderSection(
        "Uncommitted",
        uncommitted,
        { source: Icon.Pencil, tintColor: Color.Yellow },
        "uncommitted",
        config.editorApp,
      )}
      {renderSection("Unpushed", unpushed, Icon.Upload, "unpushed", config.editorApp)}
      <MenuBarExtra.Section>
        <MenuBarExtra.Item
          title="Open Reponizer"
          icon={Icon.MagnifyingGlass}
          onAction={() => launchCommand({ name: "search-repos", type: LaunchType.UserInitiated })}
        />
        <MenuBarExtra.Item title="Rescan Now" icon={Icon.ArrowClockwise} onAction={rescan} />
        {index && <MenuBarExtra.Item title={`Last scan: ${relativeTime(index.scannedAt)}`} icon={Icon.Clock} />}
      </MenuBarExtra.Section>
    </MenuBarExtra>
  );
}
