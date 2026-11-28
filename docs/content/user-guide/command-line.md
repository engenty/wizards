---
title: Command line
description: The wizards command – start, setup, status, update – and the settings file on your computer.
version: 0.20.5
---

## Commands

| Command | What it does |
|---|---|
| `wizards` | Shows what is running, and a menu. While it runs, you can open the studio, restart or stop it; while it doesn’t, “Start in the background” or “Start in this terminal”. Then “Update”, which restarts it into the new version, “Start at login”, “Connect AI apps”, “Account”, “Status”, “Setup”, “Uninstall” and “Help”. The first time, the setup runs first. It needs a terminal |
| `wizards start` | Starts it and opens the studio. It runs in that terminal, and Ctrl-C stops it. The first time, the setup runs first |
| `wizards studio` | Opens the studio in your browser. If it isn’t running, it starts in the background first |
| `wizards setup` | Runs the guided setup again: your account, an AI client, the browser and ffmpeg, a decision model, start at login, your AI apps. `--local` leaves the account out ([Local only](./local-only.md)) |
| `wizards account` | Shows the account this computer is signed in to: who, which organization, the credits. `sign-in` shows a link and a code and opens your browser; `sign-out` disconnects this computer |
| `wizards open` | Signs this browser in to the running studio. `--print` only prints the link; it works once, within a minute |
| `wizards status` | Shows what is installed and running, with the browser it uses for PDF, PNG and websites |
| `wizards doctor` | Shows the status and checks for problems |
| `wizards logs [n]` | While it runs, prints its last lines (100, or `n` up to 2000). Keys and tokens are taken out |
| `wizards report` | While it runs, sends the status, the model settings (never a key) and the last 500 log lines to your [account](./models.md#account), so support can see what went wrong. Nothing is sent unless you run it. The command names the report’s ID. If this computer isn’t signed in, it tells you to sign in under Settings → Account or with `wizards account sign-in` |
| `wizards stop` | Stops it, with any other copy of it still running in the background. Your data is kept. AI apps that use your wizards start it again when you use one there |
| `wizards restart` | Stops it and starts it again; after an update, that is the new version. If it isn’t running, it starts in the background |
| `wizards update` | Installs the latest version |
| `wizards sandbox add` / `remove` | Adds the sandbox where AI steps run code, or removes it. It is agentOS, about 480 MB on a Mac and 820 MB on Linux, needs no Docker and runs on macOS and Linux. Without a sandbox, steps can’t run code. It is used from the next start (`wizards restart`). `wizards sandbox` alone shows whether it is there |
| `wizards autostart on` / `off` | Starts it when you log in, or stops doing so. It is a LaunchAgent on macOS, a systemd user service on Linux and a scheduled task on Windows |
| `wizards autoupdate on` / `off` | Updates by itself or not. See [Update](./install.md#update) |
| `wizards connect [app …]` | Adds your wizards to your [AI apps](./ai-apps.md): every app found, or the ones you name |
| `wizards disconnect [app …]` | Takes them out again |
| `wizards mcp` | Runs the MCP server over stdio. AI apps start it; you don’t |
| `wizards uninstall` | Takes engenty wizards off this computer. It shows what it will remove first and asks about your data on its own; your data is kept unless you choose to delete it. `--dry-run` only shows the plan, `--yes` asks nothing and keeps your data, `--yes --delete-data` deletes it too. See [Remove](./install.md#remove) |
| `wizards bot` | Installs [wizards.bot](https://github.com/engenty/wizards/tree/main/apps/bot), your own agent in a home of your own, on this computer. It doesn’t need engenty wizards: `npx wizards bot install` works on its own. `install` puts the home into `~/.engenty/wizards/bot`, starts it with your computer on port 4748 (or the next free one; 4747 stays free for the wizards.bot Mac app) and opens its setup. `install <folder>`, for example `install .` or `install ./test01`, puts a home of its own into that folder, beside the others: its program, its data, its port and its service. Every other command takes the folder after it too; without one, it means the home in `~/.engenty/wizards`. `setup` opens the setup again and shows a code for your phone. `setup --link <address> <code>` links this computer to your home on wizards.bot, so it uses this computer’s models while this computer is on. `status` shows the home and a line for each home in a folder. `stop` stops a home until you log in again or `start` it. `tunnel` puts a home on the internet at `https://<name>.wizards.host`, once a device is paired with it. It needs no account: the name, like `k7qf2mxd3a.wizards.host`, comes from a key the tunnel keeps in the home’s `tunnel/claim.pem`, and the same key gets the same name back after `tunnel --off`. `tunnel --account` gives the home your team’s address instead, after you sign in to your wizards account (`--name test01` with it gives a second home `test01.<team>.wizards.host`). The connection goes out from your computer through our relay, and its encryption ends on your computer, so the relay can’t read it. `tunnel --tailscale` uses Tailscale Funnel instead, and `tunnel --off` takes either off again. `update` and `uninstall` do what they say. Your home’s data stays unless you add `--purge`, which asks first. On Windows it isn’t available yet |
| `wizards move-files` | Once, after the update to 0.16: moves the files of your spaces (logos, assets, documents) to where they are kept now, by their content, so the same file is stored once. Until then they don’t open. Running it again moves only what is left |
| `wizards move-folder-sources` | Once, with Dateien and the new Wissen switched on: each folder the Sources plugin read into Wissen becomes a mounted folder in Dateien, and Wissen takes it from there. What you changed by hand stays yours. Running it again converts only what is left |
| `wizards validate <path …>` | Checks wizards without the studio: `.wizard` files, unpacked wizard files, or a wizard’s JSON. `--json` prints the problems as JSON |
| `wizards <name>` | Runs the file `<name>` from `~/.engenty/wizards/commands`, if it is executable, and passes every argument on. Other tools put commands there. Not on Windows |

| Option | What it does |
|---|---|
| `--yes`, `-y` | Asks nothing and installs nothing optional |
| `--local` | Sets up without an account, so nothing leaves this computer ([Local only](./local-only.md)) |
| `--client <name>` | Installs this AI client without asking: `codex`, `claude`, `antigravity`, `cursor` |
| `--no-open` | Starts without opening the browser |
| `--background`, `-s` | Starts it in the background: detached from the terminal, and the command returns. `wizards stop` stops it, and its output goes to `logs/runtime.log` |
| `--version`, `-v` | Prints the version |
| `--help`, `-h` | Lists every command |

When you start it in a terminal, it runs while that terminal is open, and Ctrl-C stops it. With
`wizards start --background` it keeps running after the terminal closes. If it is already
running, `wizards start` opens the running one instead of starting a second.

## Where things are

| Path | What it holds |
|---|---|
| `~/.engenty/wizards` | Everything engenty wizards installed. `ENGENTY_HOME` moves `~/.engenty` |
| `~/.engenty/wizards/data` | Your wizards, results and files. See [Your data](./data.md) |
| `~/.engenty/wizards/.env` | The settings file |
| `~/.engenty/wizards/plugins` | [Plugins](./plugins.md) on this computer |
| `~/.engenty/wizards/commands` | Commands other tools added: `wizards <name>` runs the file `<name>` |
| `~/.engenty/wizards/logs` | Logs: `install.log`, `update.log`, `runtime.log` when it runs in the background, `autostart.log` when a Mac starts it at login |
| `~/.engenty/wizards/engines` | The sandbox, once `wizards sandbox add` put it there: one folder per engine |
| `~/.engenty/wizards/tools`, `runtime` | Its own Node.js, and engenty wizards itself |
| `~/.engenty/wizards/bin/wizards` | The command; `~/.local/bin/wizards` links to it |

## Settings

You change most settings in the studio. The settings file `~/.engenty/wizards/.env` holds what
the studio doesn’t: one `NAME=value` per line. Restart engenty wizards after a change.

| Setting | What it does | Default |
|---|---|---|
| `APP_URL` | The address you open. Links and sign-ins use it | `http://localhost:24368` |
| `API_PORT` | The port | `24368`; if it is taken, the next free one up to `24387` |
| `CHROME_PATH` | The browser for PDF and PNG exports and steps on websites: Chrome, Edge, Chromium or Brave | The first one found: on a Mac Google Chrome, Microsoft Edge, Chromium or Brave in `/Applications` or `~/Applications`; on Linux `google-chrome`, `chromium`, `chromium-browser` or `microsoft-edge` on the PATH; on Windows Chrome, Edge, Chromium or Brave under Program Files or your local AppData. `wizards status` names it |
| `FFMPEG_PATH` | ffmpeg for MP4 videos | `ffmpeg` |
| `SANDBOX_ALLOW_HOSTS` | Addresses the sandbox reaches besides the npm and PyPI registries, comma-separated: `api.example.com`. It reaches nothing else | not set |
| `SANDBOX_DATA_URL` | The HTTPS address where the sandbox reaches engenty wizards for a wizard’s own database | `PUBLIC_URL` when it is HTTPS |
| `SANDBOX_GUESTS` | The sandbox for runs by people without an account – a wizard’s link, WhatsApp, SMS: `off` or `agentos`, never Docker. With `off`, such a run works without code and says so in its log; with `agentos`, only when agentOS is installed. Your own runs keep the server’s sandbox | `off` |
| `OLLAMA_URL` | Where Ollama answers | `http://127.0.0.1:11434/v1` |
| `LMSTUDIO_URL` | Where LM Studio answers | `http://127.0.0.1:1234/v1` |
| `LM_API_TOKEN` | LM Studio’s API token, where its server asks for one | none |
| `MLX_MODELS` | The folder of MLX’s models (Mac with Apple silicon) | `~/.engenty/models/mlx` |
| `PLUGINS_DIR` | Folders with plugins, comma-separated. If you set it, it replaces the default | `~/.engenty/wizards/plugins` |
| `PLUGINS_WATCH` | With `0`, plugins no longer load again when their files change | `1` |
| `GEOCODER_URL` | Finds the place of a location (street, town). If it is not set, a location is only coordinates, and no position leaves your computer | not set |
| `LIMIT_DEFAULT_DAILY_RUNS` | How many runs a day a shared link allows, unless the wizard sets its own limit | `50` |
| `LIMIT_VISITOR_RUNS_PER_HOUR` | How many runs one visitor can start in an hour | `6` |
| `RESULT_TTL_DAYS` | How many days the result of a run over a wizard’s link is kept | `7` |
| `STORE_TTL_DAYS` | How many days what a wizard keeps for a person stays when nobody uses it | `400` |

The OAuth clients of the built-in connectors go here too: see [Connectors](./connectors.md).
Every setting, with what it is for, is in
[.env.example](https://github.com/engenty/wizards/blob/main/.env.example).

The command passes engenty wizards only a short list of your terminal’s variables. A key your
shell exports for another project doesn’t reach it: put it into the settings file, or enter it
in the studio.
