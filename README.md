# Pi Roam for Orca

Click **π Pi Roam** in Orca’s status bar to open [Pi Roam](https://pi.dev/roam) in a built-in browser tab. The plugin starts Pi Roam if needed and remembers one chat per local workspace. New chats start in the workspace folder.

| Shortcut | Command palette | What happens |
| --- | --- | --- |
| **Alt+P** | **Pi Roam: Open** | Show the workspace’s last chat, reopen it if you closed the tab, or create the first one. |
| **Alt+Shift+P** | **Pi Roam: New Session** | Start a new private chat at the workspace root. The previous tab stays open. |

**Which chat does Alt+P remember?** The last one you opened through the plugin in that workspace. Use Pi Roam’s chat list and search to find older conversations. Browsing those chats leaves the shortcut unchanged.

## Working in two windows

Open `web` and `api` in separate Orca windows. Press **Alt+P** in each to get two independent chats, each in its own folder. Press **Alt+Shift+P** in `api` and only that workspace gets a new chat. Back in `web`, **Alt+P** still opens your original conversation.

Switching windows alone never launches Pi. If you switch away while a chat loads, the plugin checks which project has focus before showing the tab. Return to the original workspace and press **Alt+P** to bring it forward.

## Install

Install both tools on the same computer.

- [Orca Desktop](https://orca.dev/docs) 1.4.300+ with the CLI and plugins enabled. For separate project windows, use [1.4.313 or later](https://github.com/stablyai/orca/pull/68484) and restart Orca after updating.
- [Pi Roam](https://pi.dev/roam) 1.12.x with the coding app. Check the server CLI with `pi-roam --version`. The standalone `pi` command is a separate tool.

In **Orca → Settings → Plugins**, choose **Install Plugin → Git URL** and paste this URL.

```text
https://github.com/j-zhrv/orca-plugin-pi-roam-integration
```

Click **Install**, review the [permissions](#permissions-and-privacy) and enable **Pi Roam**. No build step or npm install is required.

<details>
<summary>Install from a ZIP instead</summary>

Unpack the ZIP and open a terminal in the folder containing `orca-plugin.json`.

- Linux — run `orca-ide plugin install . --json`. The command `orca` may launch a screen reader.
- macOS and Windows — run `orca plugin install . --json`.

Review the permissions. If Orca requests approval, run the exact command it returns in `error.data.command`.

</details>

## Open your first chat

1. Select a local Git worktree or folder in Orca. Click **π Pi Roam** in the status bar.
2. The plugin starts Pi Roam if needed and installs the bundled `local.orca` companion on first use. The first launch can take a minute.
3. If prompted, choose **Sign in and open session**. This grants **owner access** to your local Pi Roam in this Orca browser profile. Only approve it in a personal profile. Press **Esc** to cancel.
4. Choose a model in Pi Roam and send your first message.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| **π Waiting for Pi…** | Wait for Pi to respond. The plugin allows up to 45 seconds per session request. Repeated clicks in the same workspace share one launch. |
| **Signed out** | Press **Alt+P** to reopen the prompt. If it stays signed out, run `pi-roam login --link` locally and open the private link in the same Orca browser profile. Press **Alt+P** again. Keep the link secret. |
| **π Error** | Hover over the button for details. Run `pi-roam status`, check **Pi Roam → Plugins → local.orca**, then retry **Alt+P**. |
| A shortcut conflicts with another command | Run **Pi Roam: Open** or **Pi Roam: New Session** from the command palette. |
| A resumed chat uses a different folder | Pi keeps folder changes made inside the chat. Press **Alt+Shift+P** to start at the workspace root. |

If the saved chat was archived or deleted, **Alt+P** starts a new one.

**Compatibility.** Local worktrees and folders only. SSH, WSL remotes, VMs and paired hosts are unsupported. Tested on Linux with Orca Desktop and CLI 1.4.321 and Pi Roam 1.12.0. macOS and Windows still need native testing.

## Permissions and privacy

Orca runs a trusted Node worker with your OS account’s access. The starting folder does **not** restrict filesystem access.

- **`workspace:read`** identifies the project. The worker uses the Orca CLI to check window focus and manage browser tabs.
- **`storage:own`** saves one session ID per workspace and folder. Conversations stay in Pi Roam. The plugin sends no prompts and stores no credentials.
- **Local server.** The worker starts a stopped server on `127.0.0.1` and preserves a running server’s configuration. The [companion](roam/README.md) runs with Pi’s privileges and adds one local command without opening an HTTP endpoint.
- **Sign-in.** After you confirm, Pi issues a single-use owner link and invalidates any previous unused link. The worker passes it to that Pi tab through standard input, keeping it out of the clipboard and command line.

<details>
<summary>Upgrades, CLI paths and removal</summary>

**Upgrading from 0.1 or 0.2.** Version 0.3 removes the separate Orca sidebar. The first successful open in each workspace saves a single session ID, reusing the most recent valid entry when available. Older chats remain in Pi Roam.

**CLI paths.** If Orca cannot find a command, check its `PATH` or set `ORCA_CLI_COMMAND` and `PI_ROAM_CLI` to absolute executable paths in Orca’s environment, then restart Orca.

**Companion installation.** The plugin copies the companion into an `orca-companion-*` folder under Pi’s data directory and runs `pi-roam plugin install <copy> --yes`. This lets it survive Orca plugin updates. It can repair a missing, unpinned source from an older build and respects a disabled companion.

**Removal.** Remove the **local.orca** folder source in **Pi Roam → Plugins**. Alternatively, identify its exact source with `pi-roam plugin sources --json` and run `pi-roam plugin remove <source>`. You can then delete that companion copy and remove **Pi Roam** in **Orca → Settings → Plugins**. Your chats and Pi server remain.

</details>

<details>
<summary>Development and tests</summary>

On Linux, run these commands from the repository root. On macOS and Windows, replace `orca-ide` with `orca`.

```sh
orca-ide plugin validate . --json
orca-ide plugin check . --json
orca-ide plugin test . --json
pi-roam plugin check ./roam --json
node test/flows.test.mjs
```

With Node 22+ and the Pi Roam CLI installed, run `node test/smoke.mjs` to start a disposable local server, open empty sessions and stop it. This test uses no existing account or model.

</details>
