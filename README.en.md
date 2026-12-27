# Nexo

[Español](README.md) · **English** · [Português](README.pt-BR.md) · [简体中文](README.zh-CN.md)

> Conversations that move things.

**Nexo** is an open source alternative to Slack, designed to run on your own computer or server, without depending on paid services. It brings together messaging, forums, threads, files, search, notes, lists, calls, automations and agents as members in its own fast, calm interface.

The idea is simple: your team's conversations and context should live somewhere you can understand, run and control. Nexo stores everything in SQLite and a local folder of files, is served from a single process and needs no mandatory external services.

**Status:** local alpha `0.3.0`. License [AGPL-3.0-only](LICENSE). It installs on Windows with its own installer or runs from source with Node.js 24 and pnpm 11.

## What's new in 0.3.0

- **Signed automatic updates:** the desktop app checks at startup and every 4 hours, shows the new version, notes, size and progress, installs silently with the Tauri 2 updater signature and restarts without touching your data. Guide in [docs/UPDATES.md](docs/UPDATES.md).
- **Built-in file viewer:** images with zoom, PDFs with pages and keyboard navigation, video and audio with controls and playback speed, and small text, Markdown and CSV files (up to 256 KB), without leaving the app. Guide in [docs/FILES.md](docs/FILES.md).
- **Themes and appearance:** four themes (Papel, Noche, Alto contraste and Nexo), four accents, comfortable or compact density, chat font size and follow-the-system, stored per person.
- **Group direct messages:** up to 20 members, with their own name and color, adding, removing and leaving.
- **Automatic drafts:** saved on their own per person in every channel, DM or thread.

Full release notes: [docs/releases/0.3.0.md](docs/releases/0.3.0.md). Coming from 0.2.1, install 0.3.0 once by hand: 0.2.1 had no updater, and from 0.3.0 later versions arrive on their own.

## Screenshots

![Global search in Nexo](docs/screenshots/busqueda-escritorio.png)

<p>
  <img src="docs/screenshots/llamadas-escritorio.png" alt="Voice and video call with screen sharing" width="49%">
  <img src="docs/screenshots/notificaciones-escritorio.png" alt="Notification center with mentions and keywords" width="49%">
</p>
<p>
  <img src="docs/screenshots/notas-panel-escritorio.png" alt="Collaborative note open next to the chat" width="49%">
  <img src="docs/screenshots/automatizaciones-escritorio.png" alt="Automations panel with rules and history" width="49%">
</p>

There are more screenshots in [docs/screenshots](docs/screenshots), including the four themes (Papel, Noche, Alto contraste and Nexo), the appearance selector, mobile ones, from the 0.2.1 polish pass, from fine notifications and do not disturb, and from roles and channel permissions.

## What's included

- **Messaging:** public and private channels, 1:1 and group direct messages (from **New message → Group**, with 2 or more people and up to 20 members, generated or custom name, color, adding/removing members and leaving the group), threads, mentions, reactions, editing, deletion, attachments up to 10 MB, pinned messages, private saved items with a label and note, drafts saved automatically per person and conversation (channel, DM or thread) with a **Draft** badge in the list, and permanent links to messages (`/m/:id`) that jump to the channel and the message.
- **Space and channel templates:** when creating a space or a channel you can pick a ready-made template (Software project, Small team, Open source community, With agents; or Announcements, Project, Support, Voice and call, Agents) with channels, descriptions, colors, permissions, welcome pins, a short guide and initial notes or lists; **Start blank** is always available. A built-in library and editor let you view, duplicate, create, edit and delete workspace templates (administrators only) or personal ones (each person), with a preview and a clear warning when a channel name already exists and is skipped. Guide in [docs/TEMPLATES.md](docs/TEMPLATES.md).
- **File previews:** built-in viewer without leaving the app for images (zoom, fit and download), PDFs (pages, zoom and keyboard navigation), video and audio (controls, time and playback speed) and small text, Markdown and CSV files (up to 256 KB); lazy thumbnails for images and PDFs in chat, a clear notice for unsupported or oversized types, channel permissions, HTTP ranges, download and open in a new tab. Brief guide in [docs/FILES.md](docs/FILES.md).
- **Forums:** forum-type channels with topics, tags, filters, replies, quotes, accepted solution, pinned reply, subscriptions, moderation and its own audit log.
- **Global search:** SQLite FTS5 index over messages, topics, notes, lists and people, with filters by type, channel, person and date, grouped results and highlighting. It respects each channel's permissions.
- **Canvas-style notes:** notes per channel, forum topic or DM, block-based document (headings, paragraphs, lists, checkboxes, code, quotes, links, tables and images by URL), concurrent editing per block, presence and version history.
- **Lists:** tables per channel with configurable columns (text, person, date, status, label), templates, filters, sorting, comments and due dates.
- **Scheduled messages and reminders:** send messages at a specific time and set reminders on messages, with their own panel and cancellation.
- **Voice and video calls:** audio, camera and screen sharing in channels and DMs for up to 6 people with mesh WebRTC, no paid services. For calls across networks, Tailscale ICE candidates or coturn are used.
- **Notifications:** per-channel and per-workspace level (all, mentions and keywords only, or nothing) from the channel menu, the workspace menu and Settings; accent-insensitive keywords; `@aquí` and `@canal` mentions; per-person Do Not Disturb with 30 min, 1 hour, until tomorrow (08:00 local time) or custom hours, weekdays and time zone; one grouped notification per conversation with click to the exact message and mark as read; per-channel and per-workspace unread counters, separate mention dot and app icon badge; built-in sounds per notification kind with total silence; muted agents; notification center, summary on reconnect and native browser or Windows notifications.
- **ACP agents as members:** an agent has a user, avatar, agent chip and per-channel permissions; it reads recent history, replies in streaming, requests human approvals and can be stopped. Includes a WebSocket ↔ stdio bridge, a local demo agent and presets for Claude Code and Codex. Turn, token and cost limits, test mode, approval policies, defense against malicious instructions and auditing all live on the server.
- **Automations:** per-space rules with message, forum, list and schedule triggers; chained actions to send messages, create rows, open topics, notify people and mention agents; preview, history, per-minute limit, anti-loop protection, administrator permissions and auditing.
- **Roles and channel permissions:** custom roles with name, color and eight permissions (channels, members, remove, invites, agents, moderate, audit and calls), several roles per person, per-channel permissions for writing, reacting, opening threads, inviting and managing with inheritance and overrides, private channels by people and roles, a "who can do what" panel with cards and a channel permissions modal; all enforced on the server.
- **Space administration:** settings, members, roles, managed invitations with expiry and uses, channels, custom emojis, profile with avatar and status, favorites and audit of administrative actions.
- **Backups, export and import:** automatic and manual hot backups of SQLite and `uploads/`, validated restore with a prior backup, portable ZIP export of the space without secrets and import from Slack (standard ZIP) or Discord (DiscordChatExporter).
- **Remote access:** Cloudflare Tunnel and Tailscale Serve/Funnel with trusted proxies, `Secure` cookies, public URL, scoped CORS and origin checking on WebSocket.
- **Windows desktop:** Tauri 2 app with the server and Node.js included, data in `%LOCALAPPDATA%\NexoData`, system tray, single instance, native dialog for saving downloads, external links in the browser, notifications and calls.
- **Appearance:** four built-in themes on CSS tokens (Papel, Noche, Alto contraste and Nexo), four accents (coral, forest green, gold and violet), comfortable or compact density, chat font size and a "follow the system" option, with live preview in **Appearance settings**. The preference is stored per person on the server and applied on load without flash, including in the Tauri desktop app; AA contrast is checked with `pnpm contrast:check` and reduced motion is respected.
- **Automatic updates:** the Windows desktop app uses the official Tauri 2 updater and GitHub Releases. It checks at startup and every 4 hours, shows a built-in dialog with release notes, size and progress, installs a signed package silently, restarts without touching `%LOCALAPPDATA%\NexoData`, and lets you check for updates and see the current version in **Settings** or **Help → Check for updates**. Key, publishing and rollback guide in [docs/UPDATES.md](docs/UPDATES.md).
- **Adaptive interface:** sidebar with quick search, command palette (`Ctrl/Cmd+K`), keyboard shortcuts, mobile design with a secondary actions menu, lazy panels, focus trapped in dialogs and reduced motion mode.

### What's not there yet

Nexo is honestly an alpha. It does not include call recording, transcription or moderation, Clips, workflows with a persistent queue, SDK, MCP server, SSO/SCIM, configurable retention, federation between spaces, push notifications or a native mobile app with Expo. The Windows installer is not signed, so SmartScreen warns. Calls work in a mesh for small groups (maximum 6 participants and no LiveKit SFU); images in notes are URL links; text, Markdown and CSV previews are limited to 256 KB and unsupported types (ZIP, Office, SVG, HTML) are offered for download; backups are local and not encrypted; scheduled messages, reminders and automations use a scheduler in a single process. The [parity matrix](docs/PARITY.md) says what is done, what is partial and what is missing.

## Install on Windows

The desktop app includes Node.js, the server and the compiled web app inside the installer: you don't need to install Node or pnpm to use it.

1. Download `Nexo_0.3.0_x64-setup.exe` from the repository's **Releases** page (the installer is attached as a release file; it is not versioned in git). If you build from source, `pnpm desktop:build` leaves it in `releases/Nexo_0.3.0_x64-setup.exe`.
2. Run the `.exe` with a double click. If Windows SmartScreen shows "Windows protected your PC", click **More info** and then **Run anyway**. The installer is not signed with a paid certificate; this is the expected warning if you downloaded the file from a trusted source.
3. Follow the wizard (in Spanish or English). The installation is per user in `%LOCALAPPDATA%\Nexo`, without asking for administrator rights, and creates shortcuts on the desktop and in the Start menu. It also supports silent installation with `/S`.
4. Open **Nexo** and create your account and your space. Data is stored in `%LOCALAPPDATA%\NexoData` and is kept when updating, uninstalling or reinstalling.

- **Requirements:** 64-bit Windows 10 or 11. WebView2 comes with Windows 11 and an updated Edge; if it's missing, the installer downloads Microsoft's official bootstrapper (requires a connection in that case).
- **File:** `Nexo_0.3.0_x64-setup.exe`, attached to the v0.3.0 release together with the signed updater package and `latest.json`. GitHub shows the size of each attached file.
- **Verification:** there is no fixed SHA-256 published in the release notes, because the installer is built when the release is published; the update package itself is signed with the Tauri updater key and the app verifies it before installing.
- **Update and uninstall:** from 0.3.0 Nexo updates itself from GitHub Releases (0.2.1 does not include the updater, so the first time you must install 0.3.0 manually). Manual updates still work: close Nexo completely (**Nexo → Exit Nexo**), run the new installer over it and your data is kept. To uninstall, use **Installed apps** or `%LOCALAPPDATA%\Nexo\uninstall.exe`; `%LOCALAPPDATA%\NexoData` is not deleted automatically.

Full guide to the desktop app, building, SmartScreen, updates and uninstalling: [docs/DESKTOP.md](docs/DESKTOP.md) and [docs/UPDATES.md](docs/UPDATES.md). Notes for this version: [docs/releases/0.3.0.md](docs/releases/0.3.0.md).

## Run from source

Requirements: **Node.js 24 or higher** (uses `node:sqlite`) and **pnpm 11**.

```bash
pnpm install
pnpm dev
```

Open <http://127.0.0.1:5173>. The development server listens on `127.0.0.1:4000` and Vite proxies `/api` and `/ws`.

To try the production build:

```bash
pnpm build
pnpm start
```

Open <http://127.0.0.1:4000>. The server serves the compiled client and the API from the same origin. Data is stored in `./data/nexo.db` and `./data/uploads/`; you can change it with `NEXO_DATA_DIR`. To configure the port, backups, remote access or agents, copy `.env.example` to `.env` (Nexo works with no additional configuration).

Project checks (lint, types, tests, build, bundle budget and measurements):

```bash
pnpm check   # or its alias pnpm verify
```

Verification always runs on your machine. If you want it to run before every commit, enable the optional included hook with `git config core.hooksPath .githooks` (skip it with `git commit --no-verify`).

Branches and releases: the working branch is `dev`; changes land on `main` only through a pull request from `dev` to `main`, and `main` holds stable versions only. Releases come from an annotated tag on `main` (`v0.3.0`, `v0.3.1`…). See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

To build the desktop app and installer on Windows you need Rust, Visual Studio Build Tools 2022 with "Desktop development with C++" and the Windows SDK. Then: `pnpm desktop:build`. Details are in [docs/DESKTOP.md](docs/DESKTOP.md).

### First steps

1. Create an account. A space called "Your name's space" is created with the `#general` channel.
2. Create public or private channels from the sidebar.
3. Open another person's profile to start a direct message.
4. Use **Invite** to copy the space link.
5. Press `Ctrl/Cmd + K` to open the command palette or `?` to see the shortcuts.

## Use it remotely (Cloudflare Tunnel and Tailscale)

Nexo can leave your computer without opening router ports with **Cloudflare Tunnel** (`cloudflared`) or **Tailscale Serve/Funnel**. The server accepts forwarded headers only from trusted proxies, uses the client's real IP in the rate limiter, marks cookies `Secure` when they arrive over real HTTPS and checks the WebSocket origin.

Minimum configuration if the tunnel runs on the same machine:

```bash
HOST=127.0.0.1
PORT=4000
NEXO_TRUSTED_PROXIES=127.0.0.1,::1
NEXO_PUBLIC_URL=https://nexo.tudominio.com
COOKIE_SECURE=auto
```

Validate the configuration with `pnpm remote:check` and follow the step-by-step guide in [docs/REMOTE.md](docs/REMOTE.md). Voice and video calls also need a path for audio and video: Tailscale or coturn; Cloudflare Tunnel and Tailscale Funnel don't carry WebRTC on their own. We explain it in [docs/CALLS.md](docs/CALLS.md).

Before exposing Nexo to the Internet, read [SECURITY.md](SECURITY.md): this version does not verify emails, does not recover passwords and does not encrypt data at rest.

## Backups, import and agents

- **Backup and restore:** automatic backups every 24 h and manual ones from **Manage space → Backups**, configurable retention, validated restore with `pnpm backup:restore` and portable ZIP export of the space. Guide in [docs/BACKUP.md](docs/BACKUP.md).
- **Import from Slack or Discord:** from **Manage space → Import** or on an empty installation; prior analysis, cancelable progress, summary of warnings and imported users with no access until they receive an invitation. Guide in [docs/IMPORT.md](docs/IMPORT.md).
- **ACP agents:** create an agent in **Agents**, copy the token and connect the local demo with `pnpm agent:demo -- --token nexo_ag_…` or a Claude Code or Codex adapter. Guide in [docs/AGENTS.md](docs/AGENTS.md).

## Stack

| Layer       | Technology                                                               |
| ----------- | ------------------------------------------------------------------------ |
| Monorepo    | pnpm workspaces, TypeScript 7, Biome 2                                   |
| Server      | Node.js 24, Fastify 5, Zod 4, `node:sqlite` (SQLite with WAL and FTS5)   |
| Real time   | WebSocket with `@fastify/websocket`                                      |
| Voice/video | Mesh WebRTC in the browser, optional coturn                              |
| Agents      | ACP v1 (JSON-RPC), custom WebSocket ↔ stdio bridge                       |
| Client      | React 19, Vite 8, custom CSS, Manrope and Newsreader                     |
| Desktop     | Tauri 2 (Rust and WebView2)                                              |
| Tests       | Vitest 5, Biome and `tsc --noEmit`; local verification with `pnpm check` |

There is no Postgres, Valkey, S3, OpenSearch or Docker at this stage. The decision is in [ADR 0001](docs/DECISIONS/0001-local-first-sqlite.md) and the full architecture in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Documentation

- [Release notes 0.3.0](docs/releases/0.3.0.md) and [changes](CHANGELOG.md)
- [Windows desktop app](docs/DESKTOP.md)
- [Automatic updates: keys, publishing and rollback](docs/UPDATES.md)
- [Remote access with Cloudflare Tunnel and Tailscale](docs/REMOTE.md)
- [Voice and video calls and coturn](docs/CALLS.md)
- [File previews](docs/FILES.md)
- [Space and channel templates](docs/TEMPLATES.md)
- [Backup, restore and export](docs/BACKUP.md)
- [Import from Slack and Discord](docs/IMPORT.md)
- [ACP agents](docs/AGENTS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Product plan and budgets](docs/PLAN.md)
- [Slack parity matrix](docs/PARITY.md) and [roadmap](ROADMAP.md)
- [Guide for coding agents and contributors](AGENTS.md)
- [Contributing](CONTRIBUTING.md), [security](SECURITY.md) and [code of conduct](CODE_OF_CONDUCT.md)

## License and credits

Nexo is distributed under the **GNU Affero General Public License v3.0 only** (`AGPL-3.0-only`); see [LICENSE](LICENSE). All current code in the monorepo, including the `@nexo/acp` package, uses that license. If in the future the SDKs, the CLI and the specifications are split into independent packages, they may be published under **Apache-2.0** to make integration easier, but that decision is not yet applied to this repository.

Nexo contains no Slack code, branding, icons, texts or assets. It is not affiliated with or endorsed by Slack Technologies. Compatibility is limited to public APIs and official exports.

Thanks to the open source projects that make it possible: [Node.js](https://nodejs.org), [SQLite](https://sqlite.org), [Fastify](https://fastify.dev), [React](https://react.dev), [Vite](https://vite.dev), [Tauri](https://tauri.app), [Rust](https://www.rust-lang.org), [Zod](https://zod.dev), [lucide](https://lucide.dev), [Manrope](https://fonts.google.com/specimen/Manrope) and [Newsreader](https://fonts.google.com/specimen/Newsreader) (SIL Open Font License), [Vitest](https://vitest.dev), [Biome](https://biomejs.dev) and [pnpm](https://pnpm.io). Thanks also to [DiscordChatExporter](https://github.com/Tyrrrz/DiscordChatExporter) and to the open source tools that make exports and testing easy.
