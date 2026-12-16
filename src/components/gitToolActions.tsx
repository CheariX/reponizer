import { Action, Icon, Toast, closeMainWindow, showToast } from "@raycast/api";
import { getConfig, gitToolName } from "../lib/config";
import { runInTerminal } from "../lib/terminal";
import { errorMessage } from "../lib/util";

/**
 * "Open in <git tool>" (⌘⇧T) and "Open in <git client>" (⌘⇧G) for a repository, each only when its
 * preference is set. A function returning elements rather than a component, so the action panel gets plain
 * Action elements wherever it is used (the repository list, Review Changes).
 */
export function gitToolActions(fullPath: string) {
  const config = getConfig();
  const command = config.gitTool;
  return [
    command && (
      <Action
        key="git-tool"
        title={`Open in ${gitToolName(command)}`}
        icon={Icon.Terminal}
        shortcut={{ modifiers: ["cmd", "shift"], key: "t" }}
        onAction={async () => {
          try {
            await runInTerminal(config.terminalApp, fullPath, command);
            await closeMainWindow();
          } catch (error) {
            await showToast({
              style: Toast.Style.Failure,
              title: `Could Not Open ${gitToolName(command)}`,
              message: errorMessage(error),
            });
          }
        }}
      />
    ),
    config.gitClientApp && (
      <Action.Open
        key="git-client"
        title={`Open in ${config.gitClientApp.name}`}
        icon={Icon.AppWindow}
        target={fullPath}
        application={config.gitClientApp}
        shortcut={{ modifiers: ["cmd", "shift"], key: "g" }}
      />
    ),
  ];
}
