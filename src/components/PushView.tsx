import { Action, ActionPanel, Color, Icon, Keyboard, List, useNavigation } from "@raycast/api";
import { useMemo, useRef, useState } from "react";
import type { RepoIndexController } from "../hooks/useRepoIndex";
import { getConfig } from "../lib/config";
import { pushRepo, pushStateOf, runOnRepos, type PushState } from "../lib/ops";
import type { Repo } from "../lib/types";
import { bulkOutcome, withToast } from "./withToast";

/** Push of one repository and of the selection in the Push All list alike. */
export const PUSH_SHORTCUT: Keyboard.Shortcut = { modifiers: ["cmd"], key: "s" };

interface Candidate {
  repo: Repo;
  state: PushState;
}

/**
 * The repositories Push All would touch, from the index. Projects stay out, like in every bulk sync:
 * they are local work.
 */
function pushCandidates(ctl: RepoIndexController): Candidate[] {
  const candidates: Candidate[] = [];
  for (const entry of ctl.index?.entries ?? []) {
    if (entry.kind !== "repo" || entry.error || entry.project) continue;
    const state = pushStateOf(entry);
    if (state) candidates.push({ repo: entry, state });
  }
  return candidates;
}

/**
 * Push All: every repository with something to push, to pick from before anything is pushed. Commits
 * on a tracked branch are picked from the start, new branches are not (publishing creates something on
 * the host), and blocked ones are only listed with their reason.
 */
export function PushView({ ctl }: { ctl: RepoIndexController }) {
  const { pop } = useNavigation();
  const candidates = useMemo(() => pushCandidates(ctl), [ctl.index]);
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(candidates.filter((c) => c.state.kind === "push").map((c) => c.repo.fullPath)),
  );
  // A ref, not state: a second ⌘S while the first push runs must not start another one.
  const running = useRef(false);

  const selectable = candidates.filter((c) => c.state.kind !== "blocked");
  const toPush = selectable.filter((c) => selected.has(c.repo.fullPath)).map((c) => c.repo);

  const toggle = (fullPath: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(fullPath)) next.add(fullPath);
      return next;
    });

  const pushSelected = async () => {
    if (running.current || toPush.length === 0) return;
    running.current = true;
    try {
      await withToast(`Pushing ${repositories(toPush.length)}…`, async (toast) => {
        const results = await runOnRepos(toPush, pushRepo, getConfig().networkConcurrency, {
          onResult: (_result, done, total) => {
            toast.message = `${done}/${total}`;
          },
        });
        await ctl.refreshEntries(toPush.map((repo) => repo.fullPath));
        return bulkOutcome(results);
      });
      pop();
    } finally {
      running.current = false;
    }
  };

  const sections: { title: string; kind: PushState["kind"] }[] = [
    { title: "Unpushed Commits", kind: "push" },
    { title: "Unpublished Branches", kind: "publish" },
    { title: "Skipped", kind: "blocked" },
  ];

  return (
    <List navigationTitle="Push Repositories" searchBarPlaceholder="Filter repositories to push">
      <List.EmptyView
        icon={Icon.CheckCircle}
        title="Nothing to Push"
        description="Every repository's branch is in sync with origin."
      />
      {sections.map(({ title, kind }) => {
        const items = candidates.filter((c) => c.state.kind === kind);
        if (items.length === 0) return null;
        return (
          <List.Section key={kind} title={title} subtitle={String(items.length)}>
            {items.map(({ repo, state }) => (
              <PushItem
                key={repo.fullPath}
                repo={repo}
                state={state}
                isSelected={selected.has(repo.fullPath)}
                selectedCount={toPush.length}
                onToggle={() => toggle(repo.fullPath)}
                onPush={pushSelected}
                onSelectAll={() => setSelected(new Set(selectable.map((c) => c.repo.fullPath)))}
                onDeselectAll={() => setSelected(new Set())}
              />
            ))}
          </List.Section>
        );
      })}
    </List>
  );
}

function PushItem({
  repo,
  state,
  isSelected,
  selectedCount,
  onToggle,
  onPush,
  onSelectAll,
  onDeselectAll,
}: {
  repo: Repo;
  state: PushState;
  isSelected: boolean;
  selectedCount: number;
  onToggle: () => void;
  onPush: () => void;
  onSelectAll: () => void;
  onDeselectAll: () => void;
}) {
  const branch = repo.status?.branch ?? "HEAD";
  const blocked = state.kind === "blocked";
  const icon = blocked
    ? { source: Icon.MinusCircle, tintColor: Color.SecondaryText }
    : isSelected
      ? { source: Icon.CheckCircle, tintColor: Color.Green }
      : Icon.Circle;
  const accessories: List.Item.Accessory[] =
    state.kind === "push"
      ? [{ tag: { value: `↑${state.ahead}`, color: Color.Orange }, tooltip: `${state.ahead} commits to push` }]
      : state.kind === "publish"
        ? [{ tag: { value: "unpublished", color: Color.Blue }, tooltip: "Branch not on origin yet" }]
        : [{ text: state.reason }];
  return (
    <List.Item
      title={repo.relativePath}
      subtitle={state.kind === "push" ? `${branch} → ${repo.status?.upstream}` : branch}
      icon={icon}
      accessories={accessories}
      actions={
        <ActionPanel>
          {!blocked && <Action title={isSelected ? "Deselect" : "Select"} icon={Icon.Checkmark} onAction={onToggle} />}
          {selectedCount > 0 && (
            <Action
              title={`Push ${repositories(selectedCount)}`}
              icon={Icon.Upload}
              shortcut={PUSH_SHORTCUT}
              onAction={onPush}
            />
          )}
          <Action
            title="Select All"
            icon={Icon.CheckCircle}
            shortcut={{ modifiers: ["cmd", "shift"], key: "a" }}
            onAction={onSelectAll}
          />
          <Action
            title="Deselect All"
            icon={Icon.Circle}
            shortcut={{ modifiers: ["cmd", "shift"], key: "d" }}
            onAction={onDeselectAll}
          />
        </ActionPanel>
      }
    />
  );
}

function repositories(count: number): string {
  return count === 1 ? "1 Repository" : `${count} Repositories`;
}
