import { Action, ActionPanel, Cache, Color, Icon, LaunchProps, List, openExtensionPreferences } from "@raycast/api";
import { useEffect, useMemo, useRef, useState } from "react";
import { RepoListItem } from "./components/RepoListItem";
import { SyncProgressSection } from "./components/SyncProgress";
import { useRepoIndex } from "./hooks/useRepoIndex";
import { useSyncState } from "./hooks/useSyncState";
import { getConfig } from "./lib/config";
import type { Filter } from "./lib/filters";
import { hostOf, matchesFilter, ownerOf } from "./lib/filters";
import { PROJECTS_GROUP } from "./lib/inspect";
import type { SortOrder } from "./lib/sorting";
import { isSortOrder, SORT_ORDERS, sortEntries } from "./lib/sorting";
import type { RepoEntry } from "./lib/types";
import { searchEntries } from "./lib/search";
import { isRunning } from "./lib/syncState";
import { pluralize } from "./lib/util";

const viewCache = new Cache();
const FILTER_KEY = "filter";
const SORT_KEY = "sort-order";
const SORT_PREFIX = "sort:";

function readSortOrder(): SortOrder {
  const stored = viewCache.get(SORT_KEY);
  return isSortOrder(stored) ? stored : "path";
}

/**
 * One dropdown for both filter and sort order, since the search bar takes a single accessory. It is
 * controlled by the filter: picking a sort item changes the order and leaves the shown filter as it was.
 */
function FilterDropdown({
  hosts,
  owners,
  showProjects,
  filter,
  sortOrder,
  onFilterChange,
  onSortChange,
}: {
  hosts: string[];
  owners: string[];
  /** Only with projects switched on — they are opt-in. */
  showProjects: boolean;
  filter: Filter;
  sortOrder: SortOrder;
  onFilterChange: (filter: Filter) => void;
  onSortChange: (order: SortOrder) => void;
}) {
  return (
    <List.Dropdown
      tooltip="Filter and sort repositories"
      value={filter}
      onChange={(value) => {
        const order = value.startsWith(SORT_PREFIX) ? value.slice(SORT_PREFIX.length) : undefined;
        if (order === undefined) onFilterChange(value as Filter);
        else if (isSortOrder(order)) onSortChange(order);
      }}
    >
      <List.Dropdown.Section title="Status">
        <List.Dropdown.Item title={showProjects ? "All" : "All Repositories"} value="all" icon={Icon.Folder} />
        <List.Dropdown.Item title="Needs Attention" value="attention" icon={Icon.Warning} />
        <List.Dropdown.Item title="Remote Issues" value="remote-issues" icon={Icon.Globe} />
        <List.Dropdown.Item title="Uncommitted Changes" value="dirty" icon={Icon.Pencil} />
        <List.Dropdown.Item title="Ahead / Behind" value="unsynced" icon={Icon.ArrowClockwise} />
        <List.Dropdown.Item title="Unpushed" value="unpushed" icon={Icon.Upload} />
        <List.Dropdown.Item title="Forks" value="forks" icon={Icon.Duplicate} />
        <List.Dropdown.Item title="Forks Behind Upstream" value="fork-behind" icon={Icon.ArrowDown} />
        <List.Dropdown.Item title="Offloaded" value="offloaded" icon={Icon.Cloud} />
        <List.Dropdown.Item title="Sync Failures" value="sync-failed" icon={Icon.XMarkCircle} />
      </List.Dropdown.Section>
      {showProjects && (
        <List.Dropdown.Section title="Category">
          <List.Dropdown.Item title="Repositories" value="repos" icon={Icon.Folder} />
          <List.Dropdown.Item
            title="Projects"
            value="projects"
            icon={{ source: Icon.Folder, tintColor: Color.Purple }}
          />
        </List.Dropdown.Section>
      )}
      <List.Dropdown.Section title="Sort Order">
        {SORT_ORDERS.map((order) => (
          <List.Dropdown.Item
            key={order.value}
            title={`Sort by ${order.title}`}
            value={`${SORT_PREFIX}${order.value}`}
            icon={order.value === sortOrder ? Icon.CheckCircle : Icon.Circle}
          />
        ))}
      </List.Dropdown.Section>
      <List.Dropdown.Section title="Hosts">
        {hosts.map((host) => (
          <List.Dropdown.Item key={host} title={host} value={`host:${host}`} icon={Icon.Globe} />
        ))}
      </List.Dropdown.Section>
      <List.Dropdown.Section title="Owners">
        {owners.map((owner) => (
          <List.Dropdown.Item key={owner} title={owner} value={`owner:${owner}`} icon={Icon.Person} />
        ))}
      </List.Dropdown.Section>
    </List.Dropdown>
  );
}

interface Section {
  /** Unique even when a repo group happens to be named like the projects section. */
  key: string;
  title: string;
  entries: RepoEntry[];
}

/** Counts repos and projects apart, so a flat order that mixes them says what it holds. */
function sectionSubtitle(entries: RepoEntry[]): string {
  const projects = entries.filter((entry) => entry.project).length;
  const repos = entries.length - projects;
  if (projects === 0) return pluralize(repos, "repo");
  if (repos === 0) return pluralize(projects, "project");
  return `${pluralize(repos, "repo")} · ${pluralize(projects, "project")}`;
}

/** "Show Failures" of a Fetch All or Pull All toast opens the list on this filter. */
type LaunchContext = { filter?: Filter };

export default function Command(props: LaunchProps<{ launchContext: LaunchContext }>) {
  const ctl = useRepoIndex();
  const sync = useSyncState();
  const [searchText, setSearchText] = useState("");
  const query = searchText.trim();
  const showProjects = useRef(!!getConfig().projectsRoot).current;
  const [storedFilter, setStoredFilter] = useState<Filter>(
    () => props.launchContext?.filter ?? (viewCache.get(FILTER_KEY) as Filter) ?? "all",
  );
  const setFilter = (value: Filter) => {
    viewCache.set(FILTER_KEY, value);
    setStoredFilter(value);
  };
  const [showDetail, setShowDetail] = useState(false);
  const [sortOrder, setSortOrderState] = useState<SortOrder>(readSortOrder);
  const setSortOrder = (order: SortOrder) => {
    viewCache.set(SORT_KEY, order);
    setSortOrderState(order);
  };

  const entries = useMemo(() => ctl.index?.entries ?? [], [ctl.index]);
  const hosts = useMemo(() => [...new Set(entries.map(hostOf).filter(Boolean))].sort(), [entries]);
  const owners = useMemo(() => [...new Set(entries.map(ownerOf).filter(Boolean))].sort(), [entries]);
  // A controlled dropdown must contain its value: a remembered host or owner that is gone shows
  // everything, and so does a remembered category once projects are switched off.
  const filter: Filter =
    (storedFilter.startsWith("host:") && !hosts.includes(storedFilter.slice("host:".length))) ||
    (storedFilter.startsWith("owner:") && !owners.includes(storedFilter.slice("owner:".length))) ||
    ((storedFilter === "repos" || storedFilter === "projects") && !showProjects)
      ? "all"
      : storedFilter;

  // A run in its own command refreshed the repos in its own copy of the cache, which this list doesn't
  // see (Tinycast hands each command a copy at its start), so the list rescans when one ends.
  const syncRunning = isRunning(sync.run);
  const wasSyncRunning = useRef(syncRunning);
  useEffect(() => {
    if (wasSyncRunning.current && !syncRunning) void ctl.refresh();
    wasSyncRunning.current = syncRunning;
  }, [syncRunning]);

  const sections = useMemo((): Section[] => {
    const filtered = entries.filter((entry) => matchesFilter(entry, filter, sync.failures[entry.fullPath]));
    if (query) {
      const matches = searchEntries(filtered, query);
      return matches.length > 0 ? [{ key: "matches", title: "Best Matches", entries: matches }] : [];
    }
    if (sortOrder !== "path") {
      if (filtered.length === 0) return [];
      const title = SORT_ORDERS.find((order) => order.value === sortOrder)?.title ?? "";
      return [{ key: "flat", title: `By ${title}`, entries: sortEntries(filtered, sortOrder) }];
    }
    const projects: RepoEntry[] = [];
    const byGroup = new Map<string, RepoEntry[]>();
    for (const entry of filtered) {
      if (entry.project) {
        projects.push(entry);
        continue;
      }
      const list = byGroup.get(entry.group) ?? [];
      list.push(entry);
      byGroup.set(entry.group, list);
    }
    const repoSections = [...byGroup.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([group, list]) => ({ key: `repos:${group}`, title: group, entries: list }));
    // Projects are the work in progress, so they come first.
    if (projects.length === 0) return repoSections;
    return [{ key: "projects", title: PROJECTS_GROUP, entries: projects }, ...repoSections];
  }, [entries, filter, sortOrder, sync.failures, query]);

  return (
    <List
      isLoading={ctl.isLoading}
      isShowingDetail={showDetail}
      filtering={false}
      onSearchTextChange={setSearchText}
      searchBarPlaceholder={showProjects ? "Search repositories and projects…" : "Search repositories…"}
      searchBarAccessory={
        <FilterDropdown
          hosts={hosts}
          owners={owners}
          showProjects={showProjects}
          filter={filter}
          sortOrder={sortOrder}
          onFilterChange={setFilter}
          onSortChange={setSortOrder}
        />
      }
    >
      {entries.length === 0 && ctl.scanError ? (
        <List.EmptyView
          icon={Icon.Warning}
          title="Could Not Scan Repositories"
          description={ctl.scanError}
          actions={
            <ActionPanel>
              <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
              <Action title="Try Again" icon={Icon.ArrowClockwise} onAction={() => ctl.refresh()} />
            </ActionPanel>
          }
        />
      ) : (
        <List.EmptyView
          icon={Icon.Folder}
          title={ctl.isLoading ? "Scanning…" : query ? "No Matches" : "No Repositories Found"}
          description={
            ctl.isLoading
              ? undefined
              : query
                ? "No name or path contains every word of the search."
                : "Clone something with the “Clone Repository” command, or check the root folder."
          }
          actions={
            <ActionPanel>
              <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
            </ActionPanel>
          }
        />
      )}
      {!query && <SyncProgressSection sync={sync} showFailures={() => setFilter("sync-failed")} />}
      {sections.map((section) => (
        <List.Section key={section.key} title={section.title} subtitle={sectionSubtitle(section.entries)}>
          {section.entries.map((entry) => (
            <RepoListItem
              key={entry.fullPath}
              entry={entry}
              syncFailure={sync.failures[entry.fullPath]}
              flat={!!query || sortOrder !== "path"}
              ctl={ctl}
              showDetail={showDetail}
              setShowDetail={setShowDetail}
              sortOrder={sortOrder}
              setSortOrder={setSortOrder}
            />
          ))}
        </List.Section>
      ))}
    </List>
  );
}
