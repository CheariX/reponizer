import { Action, ActionPanel, Clipboard, Form, Icon, Toast, showToast } from "@raycast/api";
import { useMemo, useRef, useState } from "react";
import { getConfig } from "../lib/config";
import { executeProjectCreate, planProjectCreate } from "../lib/create";
import { projectPlacementProblem } from "../lib/targets";
import type { RepoEntry } from "../lib/types";
import { errorDetails, errorMessage, tildify } from "../lib/util";

/** A project with git is an empty repository without a remote; without git, a plain folder. */
type ProjectType = "git" | "folder";

interface CreateProjectFormProps {
  entries: RepoEntry[];
  initialName?: string;
  /** Only for the pushed variant — Raycast owns a root command's title. */
  navigationTitle?: string;
  /** Runs once the folder exists: refresh the index and navigate away. */
  onCreated: (fullPath: string) => Promise<void>;
}

export function CreateProjectForm({ entries, initialName, navigationTitle, onCreated }: CreateProjectFormProps) {
  const config = useRef(getConfig()).current;
  const [type, setType] = useState<ProjectType>("git");
  const [name, setName] = useState(initialName?.trim() ?? "");
  const [isWorking, setIsWorking] = useState(false);
  const [nameError, setNameError] = useState<string>();
  // isLoading does not disable the submit action, and state lags a render behind: a quick second
  // submit would race the first, and its rollback could remove the folder the first one is using.
  const inFlight = useRef(false);

  const plan = useMemo(() => planProjectCreate(config, { name, git: type === "git" }), [config, name, type]);
  const problem = plan && projectPlacementProblem(entries, plan.name);

  const submit = async () => {
    if (inFlight.current) return;
    if (!config.projectsRoot) {
      setNameError("The projects folder is the repositories root. Pick another one in the preferences.");
      return;
    }
    if (!plan) {
      setNameError("Enter a name made of letters, digits, “.”, “_”, and “-”, starting with a letter or digit.");
      return;
    }
    if (problem) {
      setNameError(problem);
      return;
    }

    inFlight.current = true;
    setIsWorking(true);
    const toast = await showToast({ style: Toast.Style.Animated, title: `Creating ${plan.name}…` });
    try {
      await executeProjectCreate(config.root, plan);
    } catch (error) {
      // Nothing is left behind when creating fails, so the form stays open for another attempt.
      inFlight.current = false;
      setIsWorking(false);
      toast.style = Toast.Style.Failure;
      toast.title = "Could not create the project";
      toast.message = errorMessage(error);
      toast.primaryAction = { title: "Copy Error", onAction: () => Clipboard.copy(errorDetails(error)) };
      return;
    }
    toast.style = Toast.Style.Success;
    toast.title = "Project created";
    toast.message = tildify(plan.destination);
    await onCreated(plan.destination);
  };

  return (
    <Form
      isLoading={isWorking}
      navigationTitle={navigationTitle}
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Create Project" icon={Icon.Plus} onSubmit={submit} />
        </ActionPanel>
      }
    >
      <Form.Dropdown
        id="type"
        title="Type"
        value={type}
        onChange={(value) => {
          setType(value as ProjectType);
          setNameError(undefined);
        }}
        info="A project stays local in your projects folder. With git, it starts as an empty repository without a remote; without, as a plain folder."
      >
        <Form.Dropdown.Item value="git" title="Project with Git" icon={Icon.Code} />
        <Form.Dropdown.Item value="folder" title="Project Without Git" icon={Icon.Folder} />
      </Form.Dropdown>
      <Form.TextField
        id="name"
        title="Project Name"
        placeholder="my-project"
        value={name}
        error={nameError}
        onChange={(value) => {
          setName(value);
          setNameError(undefined);
        }}
        autoFocus
      />
      <Form.Separator />
      <Form.Description title="Location" text={plan ? tildify(plan.destination) : "—"} />
      <Form.Description
        title="Created As"
        text={
          type === "git"
            ? "An empty git repository without a remote — once it has an origin, “Relocate Folder to Match Origin” moves it among your repositories"
            : "A plain folder without git — “Initialize Git Repository” adds git later"
        }
      />
      {problem && <Form.Description title="⚠︎" text={problem} />}
    </Form>
  );
}
