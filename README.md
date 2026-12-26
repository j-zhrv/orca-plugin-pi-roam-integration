# Pi Roam for Orca

Open Pi Roam in the local folder you are working in. Use the π button in the status bar for quick access or the π panel in the right sidebar to revisit a chat.

| Action | Shortcut | Result |
| --- | --- | --- |
| **π Pi Roam** or **Pi Roam: Open** | Alt+P | Focus or restore the last session opened by this plugin in the current workspace. Create one if none exists. |
| **Pi Roam: New Session** | Alt+Shift+P | Start a separate private conversation in this folder. Keep the old conversation and tab. |

## Workspace history

Open **Pi Roam** in Orca’s right sidebar. **Continue** opens the most recent chat. Select any row to focus its tab or reopen it. It then becomes the target of Alt+P. **New chat** leaves the other conversations intact. Search appears when there are more than five chats.

The list keeps the last 50 chats opened through this plugin per workspace. Upgrading from 0.1 brings forward the one session that version saved for each workspace. Pi keeps older conversations independently. Use the refresh button to pick up names from an open Pi tab. The panel falls back to the opening time when a name is unavailable.

The status button shows startup, sign-in, and errors. Click **π Sign in** or press Alt+P to return to the sign-in prompt. Opening the sidebar or switching workspaces only checks local state. Only opening a chat can start Pi.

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

- Orca runs a trusted Node worker with your OS user's access. It requests `workspace:read` and `storage:own`, uses the local Orca CLI to manage browser tabs and the Pi Roam CLI to locate the default Pi. The worker starts a stopped server on loopback. Existing servers keep their configuration.
- On first use, the worker copies the bundled **local.orca** server plugin into its own `orca-companion-*` folder under the Pi data directory and runs `pi-roam plugin install <copy> --yes`. This copy survives Orca’s cleanup of old builds. When you open a chat, the worker can replace a missing, unpinned source from an earlier Orca build. This loads local code with the Pi server's privileges. It adds one command to the owner's existing local control channel. It opens no HTTP endpoint. It respects an explicitly disabled companion.
- On a signed-out Pi session page the worker uses the local Orca browser CLI to show a confirmation. Only after confirmation does it request a single-use owner link from Pi. This invalidates any previously unused owner link. The worker passes it through standard input to a temporary password field in that same tab, pinned to its exact loopback URL. Pi handles sign-in and keeps the browser session in this profile.
- The worker listens for workspace changes. It stores session IDs, last opening times and available Pi chat titles in the plugin’s local storage under a key derived from the workspace ID and absolute path. Titles may reflect a first message. The plugin never requests transcripts. It saves no credentials, sends no prompts and enables no remote access. The session itself lives in Pi Roam. A private session starts in **This device**. The folder is the initial working directory, not a filesystem sandbox.
- If the saved conversation is gone or archived, Open creates a new one. If you change the folder or switch conversations inside Pi Roam, Open still follows the last session opened through the plugin. Use New Session to start again at the Orca workspace root.

## Compatibility and troubleshooting

Linux desktop was tested with Orca 1.4.312, CLI 1.4.321 and Pi Roam 1.12.0. macOS and Windows have platform-specific launch paths but still need native testing. SSH, WSL remotes, VMs and paired hosts are outside this release. The control channel follows Pi Roam 1.12 and may change in future releases.

- Missing command: enable the CLI, restart Orca and check its PATH. Optional absolute executable overrides are `ORCA_CLI_COMMAND` and `PI_ROAM_CLI` in Orca's environment.
- Shortcut conflict: run the command from the palette. If the status bar says Error, hover for the cause. Check `pi-roam status`, Pi Roam → Plugins → local.orca, and the workspace path.
- Removal: first use Pi Roam → Plugins to remove the **local.orca** folder source, or find the exact source with `pi-roam plugin sources --json` and use `pi-roam plugin remove <source>`. After detaching the source you can delete that specific companion copy. Then remove Pi Roam in Orca → Settings → Plugins. Existing conversations and the shared Pi server remain.

## Development

Run `orca-ide plugin validate . --json`, `orca-ide plugin check . --json`, `orca-ide plugin test . --json` and `pi-roam plugin check ./roam --json`. Run `node test/flows.test.mjs` for individual test names. To test against a clean server, run `node test/smoke.mjs` with Node 22+ and the Pi Roam CLI installed. It creates a disposable Pi on loopback, opens empty sessions and stops it. No model or existing account is used.
