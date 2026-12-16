import { Application } from "@raycast/api";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { errorMessage } from "./util";

const execFileAsync = promisify(execFile);

const TERMINAL_APP_ID = "com.apple.Terminal";
const REX_APP_ID = "com.superlogical.rex";

/** osascript's code for a refused Apple event: the user has not allowed Raycast to control the app. */
const APPLE_EVENTS_NOT_AUTHORIZED = -1743;

/**
 * Builds the `/usr/bin/open` argv that opens `dir` in the given terminal app.
 *
 * A plain `open -a <App> <folder>` (what `Action.Open` does) only works for terminals
 * that accept an "open folder" Apple event — Terminal.app, iTerm2, and Ghostty. iTerm2
 * and Ghostty open the folder as a tab of the front window, or as a window when none is
 * open; Terminal.app always opens a window (see `openTerminalAppTab`). Most other
 * terminals take the working directory as a launch argument instead, which requires a
 * fresh instance (`open -n`) and therefore a window, or use a URL scheme (Warp).
 */
function openArgs(app: Application | undefined, dir: string): string[] {
  if (!app) return ["-b", TERMINAL_APP_ID, dir];
  const target = app.bundleId ? ["-b", app.bundleId] : ["-a", app.path];
  const id = (app.bundleId ?? "").toLowerCase();
  if (id.startsWith("dev.warp.warp")) {
    return [...target, `warp://action/new_tab?path=${encodeURIComponent(dir)}`];
  }
  switch (id) {
    case "org.alacritty":
    case "io.alacritty":
      return ["-n", ...target, "--args", "--working-directory", dir];
    case "net.kovidgoyal.kitty":
      return ["-n", ...target, "--args", "--single-instance", "--directory", dir];
    case "com.github.wez.wezterm":
      // Without --always-new-process, `start` delegates to an already-running GUI
      // instance and the --cwd can get lost there (wezterm/wezterm#6218).
      return ["-n", ...target, "--args", "start", "--always-new-process", "--cwd", dir];
    default:
      return [...target, dir];
  }
}

/** Runs a JXA script, passing `args` to its `run` function; rejects with osascript's own error. */
async function runJxa(script: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync("/usr/bin/osascript", ["-l", "JavaScript", "-e", script, ...args]);
    return stdout.trim();
  } catch (error) {
    // execFile's own message repeats the command line, script included; osascript's stderr
    // reads "execution error: Error: Error: <message> (-2700)".
    const stderr = ((error as { stderr?: string }).stderr ?? "").trim();
    const reason = stderr.replace(/^execution error: (?:Error: )*/, "").replace(/ \(-?\d+\)$/, "");
    if (stderr.endsWith(`(${APPLE_EVENTS_NOT_AUTHORIZED})`)) {
      throw new Error(`${reason} Allow Raycast under System Settings › Privacy & Security › Automation.`);
    }
    throw new Error(reason || errorMessage(error));
  }
}

/**
 * JXA run by `openTerminalAppTab`. Terminal.app has neither a URL scheme nor a scripting
 * command for tabs, but it provides the "New Terminal Tab at Folder" service (a tab of the
 * front window, or a window when none is open). `NSPerformService` calls it even while the
 * service is disabled in System Settings, without Accessibility or Automation permission.
 * A Terminal that is not running is left to `open`, which starts it in the folder directly.
 */
const TERMINAL_APP_TAB_SCRIPT = `
ObjC.import("AppKit");
function run([bundleId, dir]) {
  // NSArray.count comes back as a string through the bridge; the unwrapped array is a real one.
  if (ObjC.unwrap($.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundleId)).length === 0) {
    return "not-running";
  }
  // Terminal reads the pasteboard after NSPerformService returns, so it cannot be released
  // here; one fixed name keeps a pasteboard per call from piling up in the pasteboard server.
  const pboard = $.NSPasteboard.pasteboardWithName("reponizer.terminal-tab");
  pboard.clearContents;
  pboard.writeObjects($([$.NSURL.fileURLWithPath(dir)]));
  if (!$.NSPerformService("New Terminal Tab at Folder", pboard)) {
    throw new Error("Terminal's “New Terminal Tab at Folder” service is unavailable");
  }
  return "opened";
}`;

/** Opens `dir` as a tab of a running Terminal.app; resolves false when Terminal is not running. */
async function openTerminalAppTab(dir: string): Promise<boolean> {
  return (await runJxa(TERMINAL_APP_TAB_SCRIPT, [TERMINAL_APP_ID, dir])) === "opened";
}

/**
 * JXA run by `openRexSession`. Rex's scripting dictionary creates a session with a name and
 * a starting folder and shows it, launching Rex when it is not running; `activate` brings
 * Rex to the front, as `open` does for the other terminals. Neither the open-folder event
 * (a tab of the session Rex shows) nor the "New Rex Session at Folder" service (a generated
 * name) can name the session. Apple events need Raycast's Automation permission for Rex,
 * which macOS asks for once.
 */
const REX_SESSION_SCRIPT = `
function run([bundleId, name, dir]) {
  const rex = Application(bundleId);
  rex.newSession({ named: name, at: dir });
  rex.activate();
}`;

/** Opens `dir` in a new Rex session named `name`. */
async function openRexSession(dir: string, name: string): Promise<void> {
  await runJxa(REX_SESSION_SCRIPT, [REX_APP_ID, name, dir]);
}

/**
 * Env for the `open` call, mimicking a Finder launch: `open` forwards the caller's
 * environment to a freshly launched app, and Raycast's runtime carries a BCP-47
 * `LC_ALL` (e.g. `en_DE-u-hc-h23-…`) that is not a valid POSIX locale — shells in
 * the new terminal would warn "setlocale: cannot change locale". Without the
 * variables the terminal derives its own locale, as it does when started normally.
 */
function launchEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "LANG" && !key.startsWith("LC_")));
}

/**
 * Opens `dir` in the configured terminal app, adapting the launch command to the app:
 * Rex gets a new session named `name` (the repository's name); other terminals get a new
 * tab where they offer one without extra setup, otherwise a new window.
 */
export async function openInTerminal(app: Application | undefined, dir: string, name: string): Promise<void> {
  const id = (app ? app.bundleId : TERMINAL_APP_ID)?.toLowerCase();
  if (id === REX_APP_ID) return openRexSession(dir, name);
  if (id === TERMINAL_APP_ID.toLowerCase() && (await openTerminalAppTab(dir))) return;
  await execFileAsync("/usr/bin/open", openArgs(app, dir), { env: launchEnv() });
}

const ITERM_APP_ID = "com.googlecode.iterm2";
const GHOSTTY_APP_ID = "com.mitchellh.ghostty";

/** Shells whose `-l -c` means login shell, run a command; others (tcsh, nu, elvish, …) get zsh for the tool. */
const POSIX_LIKE_SHELLS = new Set(["zsh", "bash", "sh", "ksh", "dash", "fish"]);

/** The user's login shell: the directory service's entry (current even after chsh), then $SHELL, then zsh. */
function loginShell(): string {
  let shell: string | undefined;
  try {
    shell = os.userInfo().shell ?? undefined;
  } catch {
    // No passwd entry: fall through to the environment.
  }
  for (const candidate of [shell, process.env.SHELL]) {
    if (candidate && path.isAbsolute(candidate) && fs.existsSync(candidate)) return candidate;
  }
  return "/bin/zsh";
}

/** Quotes `value` for /bin/sh. Only used inside the launch script, which sh reads from a file, never a tty. */
function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * The /bin/sh script that runs the git tool. It changes into `dir`, runs `command` through the user's login
 * shell (`-l`: the PATH from the login files, where Homebrew sets it up — Raycast's own PATH lacks it),
 * reports a failure and waits for Return, and then becomes that login shell in the folder, so the window
 * stays usable, as with "Open in Terminal". Not interactive (`-i`) on purpose: rc files commonly start a
 * multiplexer there (`exec zellij`, `exec tmux`), which would replace the shell before the tool ever ran.
 * Neither `dir` nor `command` is ever typed into a terminal: control characters in a folder name would act
 * as keystrokes there, and fish or nushell parse quotes differently from sh.
 */
function launchScript(dir: string, command: string): string {
  const shell = loginShell();
  const posixLike = POSIX_LIKE_SHELLS.has(path.basename(shell));
  const runShell = posixLike ? shell : "/bin/zsh";
  return [
    "#!/bin/sh",
    'rm -f -- "$0"',
    `cd -- ${shQuote(dir)} || { printf '\\nCould not open the folder.\\n'; exec ${shQuote(shell)}${posixLike ? " -l" : ""}; }`,
    `${shQuote(runShell)} -l -c ${shQuote(command)}`,
    "status=$?",
    // Wait before the shell takes over: a multiplexer the shell starts (zellij, tmux) would hide the message.
    `[ "$status" -eq 0 ] || { printf '\\n%s exited with status %s. Press Return to continue.' ${shQuote(command)} "$status"; read -r _; }`,
    `exec ${shQuote(shell)}${posixLike ? " -l" : ""}`,
    "",
  ].join("\n");
}

/** Where launch scripts go: a private folder in the temp dir, cleared of scripts older than a day. */
async function scriptDir(): Promise<string> {
  const dir = path.join(os.tmpdir(), "reponizer-git-tool");
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  for (const name of await fs.promises.readdir(dir)) {
    const file = path.join(dir, name);
    const stat = await fs.promises.stat(file).catch(() => undefined);
    if (stat && stat.mtimeMs < dayAgo) await fs.promises.rm(file, { force: true });
  }
  return dir;
}

/**
 * Writes the launch script and returns its path. `.command` makes Terminal.app run it when opened, without
 * Automation permission. The path is typed into iTerm2's shell, so it has to be plain: the temp dir and a
 * random name, checked against anything a shell or a tty would act on.
 */
async function writeLaunchScript(dir: string, command: string): Promise<string> {
  const file = path.join(await scriptDir(), `${crypto.randomUUID()}.command`);
  if (!/^[\w./-]+$/.test(file)) throw new Error(`Unexpected characters in the temporary folder ${os.tmpdir()}`);
  await fs.promises.writeFile(file, launchScript(dir, command), { mode: 0o700, flag: "wx" });
  // Terminal refuses a .command file without its execute bit ("you don't have the necessary access
  // rights"); chmod makes sure of it, whatever the umask or writeFile's mode did.
  await fs.promises.chmod(file, 0o700);
  return file;
}

/**
 * JXA run for iTerm2: types `line` into a new tab of the front window, or into the window iTerm2 opens when it
 * starts (waiting for it instead of creating a second one), or into a new window when none is open. Needs
 * Raycast's Automation permission for iTerm2, which macOS asks for once.
 */
const ITERM_COMMAND_SCRIPT = `
ObjC.import("AppKit");
function run([bundleId, line]) {
  const wasRunning =
    ObjC.unwrap($.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundleId)).length > 0;
  const iterm = Application(bundleId);
  iterm.activate();
  if (!wasRunning) {
    for (let i = 0; i < 50 && iterm.windows.length === 0; i++) delay(0.1);
  }
  let session;
  try {
    const front = iterm.currentWindow();
    session = wasRunning ? front.createTabWithDefaultProfile().currentSession() : front.currentSession();
  } catch (error) {
    // No window, or none current (only a hotkey window, all minimized).
    session = iterm.createWindowWithDefaultProfile().currentSession();
  }
  session.write({ text: line });
}`;

/** Env for terminals started to run a command: like `launchEnv`, minus what would mislead the tool. */
function commandEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(launchEnv()).filter(([key]) => key !== "TERM" && !/^(TERM_PROGRAM|NODE_|ELECTRON_)/.test(key)),
  );
}

/**
 * Runs `command` (the user's own, from the preferences) in `dir` in the configured terminal app, through a
 * launch script (`launchScript`). Terminal.app opens the script as a window, iTerm2 gets a tab, the
 * launch-argument terminals a window of a new instance. Terminals that can't start a command (Warp, Rex,
 * unknown apps) reject before anything is written.
 */
export async function runInTerminal(app: Application | undefined, dir: string, command: string): Promise<void> {
  const id = (app ? app.bundleId : TERMINAL_APP_ID)?.toLowerCase() ?? "";
  const target = ["-b", app?.bundleId ?? TERMINAL_APP_ID];
  let argsFor: (script: string) => string[];
  switch (id) {
    case TERMINAL_APP_ID.toLowerCase():
      argsFor = (script) => [...target, script];
      break;
    case ITERM_APP_ID:
      argsFor = () => [];
      break;
    case "org.alacritty":
    case "io.alacritty":
      argsFor = (script) => ["-n", ...target, "--args", "--working-directory", dir, "-e", "/bin/sh", script];
      break;
    case "net.kovidgoyal.kitty":
      argsFor = (script) => ["-n", ...target, "--args", "--single-instance", "--directory", dir, "/bin/sh", script];
      break;
    case "com.github.wez.wezterm":
      argsFor = (script) => [
        "-n",
        ...target,
        "--args",
        "start",
        "--always-new-process",
        "--cwd",
        dir,
        "--",
        "/bin/sh",
        script,
      ];
      break;
    case GHOSTTY_APP_ID:
      // Launch arguments are config for the whole instance: a later "Open in Terminal" that macOS hands
      // to this instance would open in this folder and run the (long deleted) script. So the instance
      // quits with its last window instead of lingering, as Ghostty does by default on macOS.
      // Ghostty takes everything after -e as the command, so it has to come last.
      argsFor = (script) => [
        "-n",
        ...target,
        "--args",
        `--working-directory=${dir}`,
        "--quit-after-last-window-closed=true",
        "-e",
        "/bin/sh",
        script,
      ];
      break;
    default:
      throw new Error(
        `${app?.name ?? "This terminal"} can't start a command. Terminal, iTerm2, Ghostty, kitty, Alacritty, and WezTerm can; pick one under Terminal in the preferences.`,
      );
  }
  const script = await writeLaunchScript(dir, command);
  try {
    if (id === ITERM_APP_ID) {
      await runJxa(ITERM_COMMAND_SCRIPT, [ITERM_APP_ID, `exec /bin/sh ${script}`]);
    } else {
      await execFileAsync("/usr/bin/open", argsFor(script), { env: commandEnv() });
    }
  } catch (error) {
    await fs.promises.rm(script, { force: true });
    throw error;
  }
}
