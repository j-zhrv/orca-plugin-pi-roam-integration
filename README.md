# Pi Roam for Orca

Open Pi Roam in the local folder you are working in. Click **π Pi Roam** in the status bar to continue working. Use Pi Roam’s own chat list and search for older conversations.

| Action | Shortcut | Result |
| --- | --- | --- |
| **π Pi Roam** or **Pi Roam: Open** | Alt+P | Focus or restore the last session opened by this plugin in the current workspace. Create one if none exists. |
| **Pi Roam: New Session** | Alt+Shift+P | Start a separate private conversation in this folder. Keep the old conversation and tab. |

## Multiple projects

For separate project windows, use [Orca 1.4.313 or later](https://github.com/stablyai/orca/pull/68484) and restart the desktop after updating. Earlier builds can reject tab creation outside the main window.

You can open Pi Roam in another workspace while the first is still starting. Each command uses the workspace selected when you invoke it, including its folder and browser tabs. Repeated clicks during startup in the same workspace share one launch. Switching workspaces alone never starts Pi.

New tabs load in the background. The plugin checks the focused window and project again before revealing a tab. If you have moved on, press Alt+P when you return to that project.

The status button shows startup, sign-in and errors. If Pi is busy, the plugin waits up to 45 seconds for each server reply without resending the chat creation request. Click **π Sign in** or press Alt+P to return to the sign-in prompt.

**Upgrading to 0.3** removes the separate Orca sidebar panel. Alt+P resumes the session saved by 0.1 or the most recent valid entry from 0.2. The first successful session request in each workspace replaces that workspace’s old list with a single session ID. All conversations remain in Pi Roam.

## Install

You need [Orca Desktop](https://orca.dev/docs) 1.4.300 or later with its CLI and plugins enabled, and the [Pi Roam server CLI](https://pi.dev/roam) 1.12.x on the same machine. Check with `pi-roam --version`. The standalone `pi` coding CLI is a separate program. No npm install, build step or API key is needed to open a workspace.

In **Settings → Plugins**, install from the Git URL `https://github.com/j-zhrv/orca-plugin-pi-roam-integration` and review the access before enabling. To install from a ZIP instead, follow these steps.

1. Unpack the ZIP. Open a terminal in the directory containing `orca-plugin.json`.
2. Run `orca-ide plugin install . --json` on Linux or `orca plugin install . --json` on macOS and Windows. On Linux use `orca-ide` to avoid launching the screen reader.
3. Review the local plugin grants. To approve, run the exact command Orca returns in `error.data.command`. The fingerprint identifies these files and permissions. If plugins are off, enable them in **Settings → Plugins** first.
4. Select a local worktree or folder and click **π Pi Roam**. The first launch may take a minute. The status bar reports progress or shows an error with details on hover.

**First browser sign-in.** Orca uses its own browser profiles. If the Pi tab is signed out, choose **Sign in and open session** to give this profile **owner access** to your local Pi Roam. Only do this in a personal profile. Pi signs you in and the plugin returns to the same conversation. Choose a model in Pi Roam before chatting.

The prompt waits for your choice while the tab and plugin stay open. Cancel or press Escape to stay signed out. Press Alt+P to try again. If you only see **Signed out**, run `pi-roam login --link` in a local terminal, open that private link in the same Orca browser profile and press Alt+P.

## What gets installed

- Orca runs a trusted Node worker with your OS user's access. It requests `workspace:read` and `storage:own`, uses the local Orca CLI to identify the focused window and manage its browser tabs and the Pi Roam CLI to locate the default Pi. The worker starts a stopped server on loopback. Existing servers keep their configuration.
- On first use, the worker copies the bundled **local.orca** server plugin into its own `orca-companion-*` folder under the Pi data directory and runs `pi-roam plugin install <copy> --yes`. This copy survives Orca’s cleanup of old builds. When you open a chat, the worker can replace a missing, unpinned source from an earlier Orca build. This loads local code with the Pi server's privileges. It adds one command to the owner's existing local control channel. It opens no HTTP endpoint. It respects an explicitly disabled companion.
- On a signed-out Pi session page the worker uses the local Orca browser CLI to show a confirmation. Only after confirmation does it request a single-use owner link from Pi. This invalidates any previously unused owner link. The worker passes it through standard input to a temporary password field in that same tab, pinned to its exact loopback URL. Pi handles sign-in and keeps the browser session in this profile.
- The worker remembers one session ID per workspace under a key derived from the workspace ID and absolute path. It does not read chat titles or transcripts, save credentials, send prompts or enable remote access. A private session starts in **This device**. The folder sets the initial working directory and does not restrict filesystem access.
- If the saved conversation is gone or archived, Open creates a new one. If you change the folder or switch conversations inside Pi Roam, Open still follows the last session opened through the plugin. Use New Session to start again at the Orca workspace root.

## Compatibility and troubleshooting

Linux desktop was tested with Orca 1.4.312, CLI 1.4.321 and Pi Roam 1.12.0. macOS and Windows have platform-specific launch paths but still need native testing. SSH, WSL remotes, VMs and paired hosts are outside this release. The control channel follows Pi Roam 1.12 and may change in future releases.

- Missing command: enable the CLI, restart Orca and check its PATH. Optional absolute executable overrides are `ORCA_CLI_COMMAND` and `PI_ROAM_CLI` in Orca's environment.
- Shortcut conflict: run the command from the palette. If the status bar says Error, hover for the cause. Check `pi-roam status`, Pi Roam → Plugins → local.orca, and the workspace path.
- Removal: first use Pi Roam → Plugins to remove the **local.orca** folder source, or find the exact source with `pi-roam plugin sources --json` and use `pi-roam plugin remove <source>`. After detaching the source you can delete that specific companion copy. Then remove Pi Roam in Orca → Settings → Plugins. Existing conversations and the shared Pi server remain.

## Development

Run `orca-ide plugin validate . --json`, `orca-ide plugin check . --json`, `orca-ide plugin test . --json` and `pi-roam plugin check ./roam --json`. Run `node test/flows.test.mjs` for individual test names. To test against a clean server, run `node test/smoke.mjs` with Node 22+ and the Pi Roam CLI installed. It creates a disposable Pi on loopback, opens empty sessions and stops it. No model or existing account is used.
