import {
  Action,
  ActionPanel,
  Cache,
  Color,
  Icon,
  Image,
  Keyboard,
  List,
  openExtensionPreferences,
  useNavigation,
} from "@raycast/api";
import { useMemo, useRef, useState } from "react";
import { CreateProjectForm } from "./components/CreateProjectForm";
import { RepoListItem } from "./components/RepoListItem";
import { useRepoIndex } from "./hooks/useRepoIndex";
import { useSyncState } from "./hooks/useSyncState";
import { getConfig } from "./lib/config";
import { isProjectFilter, matchesProjectFilter, PROJECT_FILTERS, type ProjectFilter } from "./lib/filters";
import { searchEntries } from "./lib/search";
import { isProjectSortOrder, PROJECT_SORT_ORDERS, sortEntries, type SortOrder } from "./lib/sorting";
import { pluralize, tildify } from "./lib/util";

// Remembered apart from Search Repositories' filter and order, which offer other choices.
const viewCache = new Cache();
const FILTER_KEY = "projects-filter";
const SORT_KEY = "projects-sort-order";
const SORT_PREFIX = "sort:";

const FILTER_ICONS: Record<ProjectFilter, Image.ImageLike> = {
  all: { source: Icon.Folder, tintColor: Color.Purple },
  git: Icon.Code,
  "no-git": Icon.Folder,
  dirty: Icon.Pencil,
  uncommitted: Icon.Pencil,
};

function readFilter(): ProjectFilter {
  const stored = viewCache.get(FILTER_KEY);
  return isProjectFilter(stored) ? stored : "all";
}

/** Projects are work in progress, so the one worked on last comes first unless another order was picked. */
function readSortOrder(): SortOrder {
  const stored = viewCache.get(SORT_KEY);
  return isProjectSortOrder(stored) ? stored : "activity";
}

/** Filter and sort order share one dropdown, as in Search Repositories: the search bar takes a single accessory. */
function ProjectDropdown({
  filter,
  sortOrder,
  onFilterChange,
  onSortChange,
}: {
  filter: ProjectFilter;
  sortOrder: SortOrder;
  onFilterChange: (filter: ProjectFilter) => void;
  onSortChange: (order: SortOrder) => void;
}) {
  return (
    <List.Dropdown
      tooltip="Filter and sort projects"
      value={filter}
      onChange={(value) => {
        const order = value.startsWith(SORT_PREFIX) ? value.slice(SORT_PREFIX.length) : undefined;
        if (order === undefined) {
          if (isProjectFilter(value)) onFilterChange(value);
        } else if (isProjectSortOrder(order)) onSortChange(order);
      }}
    >
      <List.Dropdown.Section title="Projects">
        {PROJECT_FILTERS.map((item) => (
          <List.Dropdown.Item key={item.value} title={item.title} value={item.value} icon={FILTER_ICONS[item.value]} />
        ))}
      </List.Dropdown.Section>
      <List.Dropdown.Section title="Sort Order">
        {PROJECT_SORT_ORDERS.map((order) => (
          <List.Dropdown.Item
            key={order.value}
            title={`Sort by ${order.title}`}
            value={`${SORT_PREFIX}${order.value}`}
            icon={order.value === sortOrder ? Icon.CheckCircle : Icon.Circle}
          />
        ))}
      </List.Dropdown.Section>
    </List.Dropdown>
  );
}

export default function Command() {
  const config = useRef(getConfig()).current;
  // The projects share the index with the repositories: relocating a project with an origin turns it
  // into a repository, and the scan of either sees both.
  const ctl = useRepoIndex();
  const sync = useSyncState();
  const { pop } = useNavigation();
  const [searchText, setSearchText] = useState("");
  const query = searchText.trim();
  const [showDetail, setShowDetail] = useState(false);
  const [filter, setFilterState] = useState<ProjectFilter>(readFilter);
  const setFilter = (value: ProjectFilter) => {
    viewCache.set(FILTER_KEY, value);
    setFilterState(value);
  };
  const [sortOrder, setSortOrderState] = useState<SortOrder>(readSortOrder);
  const setSortOrder = (order: SortOrder) => {
    viewCache.set(SORT_KEY, order);
    setSortOrderState(order);
  };

  const projects = useMemo(() => (ctl.index?.entries ?? []).filter((entry) => entry.project), [ctl.index]);
  const shown = useMemo(() => {
    const filtered = projects.filter((entry) => matchesProjectFilter(entry, filter));
    return query ? searchEntries(filtered, query) : sortEntries(filtered, sortOrder);
  }, [projects, filter, sortOrder, query]);
  const orderTitle = PROJECT_SORT_ORDERS.find((order) => order.value === sortOrder)?.title ?? "";

  const createProject = config.projectsRoot ? (
    <Action.Push
      title="Create Project"
      icon={Icon.Plus}
      shortcut={Keyboard.Shortcut.Common.New}
      target={
        <CreateProjectForm
          entries={ctl.index?.entries ?? []}
          navigationTitle="Create Project"
          onCreated={async (fullPath) => {
            await ctl.reconcile(fullPath);
            pop();
          }}
        />
      }
    />
  ) : null;

  return (
    <List
      isLoading={ctl.isLoading}
      isShowingDetail={showDetail}
      filtering={false}
      onSearchTextChange={setSearchText}
      searchBarPlaceholder="Search projects…"
      searchBarAccessory={
        <ProjectDropdown filter={filter} sortOrder={sortOrder} onFilterChange={setFilter} onSortChange={setSortOrder} />
      }
    >
      {projects.length === 0 && ctl.scanError ? (
        <List.EmptyView
          icon={Icon.Warning}
          title="Could Not Scan Projects"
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
          icon={{ source: Icon.Folder, tintColor: Color.Purple }}
          title={
            ctl.isLoading
              ? "Scanning…"
              : query || projects.length > 0
                ? "No Matches"
                : config.projectsRoot
                  ? "No Projects Yet"
                  : "No Projects Folder"
          }
          description={
            ctl.isLoading
              ? undefined
              : query
                ? "No name contains every word of the search."
                : projects.length > 0
                  ? "No project matches the filter."
                  : config.projectsRoot
                    ? `Every folder in ${tildify(config.projectsRoot)} is a project. Create one with ⌘N, or pick another projects folder in the preferences.`
                    : "The projects folder is the repositories root. Pick another one in the preferences."
          }
          actions={
            <ActionPanel>
              {createProject}
              <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
            </ActionPanel>
          }
        />
      )}
      {shown.length > 0 && (
        <List.Section title={query ? "Best Matches" : `By ${orderTitle}`} subtitle={pluralize(shown.length, "project")}>
          {shown.map((entry) => (
            <RepoListItem
              key={entry.fullPath}
              entry={entry}
              syncFailure={sync.failures[entry.fullPath]}
              flat={false}
              ctl={ctl}
              showDetail={showDetail}
              setShowDetail={setShowDetail}
              sortOrder={sortOrder}
              setSortOrder={setSortOrder}
            />
          ))}
        </List.Section>
      )}
    </List>
  );
}
