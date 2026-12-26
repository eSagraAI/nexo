# Nexo

[Español](README.md) · [English](README.en.md) · [Português](README.pt-BR.md) · **简体中文**

> 让对话推动事情发生。

**Nexo** 是一个开源的 Slack 替代方案，旨在运行在你自己的电脑或服务器上，无需依赖付费服务。它将消息、论坛、讨论串、文件、搜索、笔记、列表、通话、自动化，以及作为成员加入的智能体，汇聚在一个自有、快速而宁静的界面中。

理念很简单：团队的对话和上下文应该存放在一个你能够理解、运行和掌控的地方。Nexo 将所有内容保存在 SQLite 和一个本地文件文件夹中，由单个进程提供服务，不需要任何强制的外部服务。

**状态：**本地 alpha 版 `0.3.0`。许可证为 [AGPL-3.0-only](LICENSE)。可在 Windows 上通过自有安装程序安装，或使用 Node.js 24 和 pnpm 11 从源代码启动。

## 0.3.0 新功能

- **已签名的自动更新：**桌面端在启动时及每 4 小时检查一次，显示新版本、说明、大小和进度，使用 Tauri 2 updater 的签名静默安装，重启时不触碰你的数据。指南见 [docs/UPDATES.md](docs/UPDATES.md)。
- **自有文件查看器：**带缩放的图片、支持页码和键盘导航的 PDF、带控件和播放速度的视频与音频，以及较小的文本、Markdown 和 CSV 文件（最大 256 KB），无需离开应用。指南见 [docs/FILES.md](docs/FILES.md)。
- **主题与外观：**四套主题（Papel、Noche、Alto contraste 和 Nexo）、四种强调色、舒适或紧凑密度、聊天字体大小以及跟随系统，按人员保存。
- **群组私信：**最多 20 名成员，支持自定义名称和颜色、添加、移除和退出。
- **自动草稿：**按人员在每个频道、私信或讨论串中自动保存。

完整版本说明：[docs/releases/0.3.0.md](docs/releases/0.3.0.md)。如果你从 0.2.1 升级，请手动安装一次 0.3.0：0.2.1 不含 updater，从 0.3.0 起后续版本会自动到达。

## 截图

![Nexo 中的全局搜索](docs/screenshots/busqueda-escritorio.png)

<p>
  <img src="docs/screenshots/llamadas-escritorio.png" alt="带屏幕共享的语音和视频通话" width="49%">
  <img src="docs/screenshots/notificaciones-escritorio.png" alt="带提及和关键词的通知中心" width="49%">
</p>
<p>
  <img src="docs/screenshots/notas-panel-escritorio.png" alt="在聊天旁打开的协作笔记" width="49%">
  <img src="docs/screenshots/automatizaciones-escritorio.png" alt="带规则和历史记录的自动化面板" width="49%">
</p>

[docs/screenshots](docs/screenshots) 中还有更多截图，包括四套主题（Papel、Noche、Alto contraste 和 Nexo）、外观选择器、移动端截图、0.2.1 打磨轮次以及精细通知与勿扰的截图。

## 包含的功能

- **消息：**公开和私有频道、1:1 与群组私信（在 **新消息 → 群组** 中选择 2 人及以上、最多 20 名成员创建，支持自动生成或自定义名称、颜色、添加/移除成员和退出群组）、讨论串、提及、表情回应、编辑、删除、最大 10 MB 的附件、置顶消息、带标签和备注的私有收藏、按人员和会话（频道、私信或讨论串）自动保存的草稿及列表中的 **草稿** 标记，以及可跳转到频道和消息的消息永久链接（`/m/:id`）。
- **工作区和频道模板：**创建工作区或频道时可直接选择现成模板（软件项目、小团队、开源社区、智能体协作；或公告、项目、支持、语音通话、智能体），包含频道、描述、颜色、权限、欢迎置顶、简短指南以及初始笔记或列表；**从空白开始**始终可用。自有模板库和编辑器支持查看、复制、创建、编辑和删除工作区模板（仅管理员）或个人模板（每位成员），带预览，并在频道名称已存在被跳过时给出清晰提示。指南见 [docs/TEMPLATES.md](docs/TEMPLATES.md)。
- **文件预览：**无需离开应用即可使用的自有查看器，支持图片（缩放、适应窗口和下载）、PDF（页码、缩放和键盘导航）、视频和音频（控件、时间和播放速度），以及较小的文本、Markdown 和 CSV 文件（最大 256 KB）；聊天中按需加载图片和 PDF 缩略图，对不支持或过大的类型给出清晰提示，并遵守频道权限，支持 HTTP 范围请求、下载和新标签页打开。简要指南见 [docs/FILES.md](docs/FILES.md)。
- **论坛：**论坛型频道，包含主题、标签、筛选、回复、引用、已采纳的解决方案、置顶回复、订阅、审核和自有审计。
- **全局搜索：**基于 SQLite FTS5 索引，覆盖消息、主题、笔记、列表和人员，支持按类型、频道、人员和日期筛选，结果分组显示并高亮匹配内容。搜索会遵守每个频道的权限。
- **Canvas 式笔记：**按频道、论坛主题或私信组织的笔记，块式文档（标题、段落、列表、复选框、代码、引用、链接、表格和通过 URL 插入的图片），按块并发编辑、在线状态和版本历史。
- **列表：**按频道组织的表格，列可配置（文本、人员、日期、状态、标签），支持模板、筛选、排序、评论和截止日期。
- **定时消息和提醒：**在指定时间发送消息，以及针对消息的提醒，带自有面板和取消功能。
- **语音和视频通话：**在频道和私信中进行音频、摄像头和屏幕共享，最多 6 人，通过 WebRTC 网状连接，无需付费服务。跨网络通话使用 Tailscale 或 coturn 的 ICE 候选。
- **通知：**可从频道菜单、工作区菜单和设置中按频道和工作区设置级别（全部、仅提及和关键词，或无）；不区分重音符号的关键词；`@aquí` 和 `@canal` 提及；按人员的勿扰模式，支持 30 分钟、1 小时、到明天（当地时间 08:00）或自定义时间、星期和时区；每个会话只发一条汇总通知，点击可打开具体消息并标记已读；按频道和工作区的未读计数、单独的提及圆点以及应用图标徽标；按通知类型的内置提示音和完全静音；静音智能体；通知中心、重新连接时的摘要以及浏览器或 Windows 原生通知。
- **作为成员的 ACP 智能体：**智能体拥有用户、头像、智能体标识和按频道设置的权限；它会读取最近的历史记录，以流式方式回复，请求人工批准，并且可以被停止。包含 WebSocket ↔ stdio 桥接、本地演示智能体，以及 Claude Code 和 Codex 的预设。轮次、token 和成本限制、测试模式、批准策略、针对恶意指令的防御和审计都位于服务器端。
- **自动化：**按工作区设置的规则，触发器包括消息、论坛、列表和定时；链式动作可发送消息、创建行、开启主题、通知人员和提及智能体；支持预览、历史记录、每分钟限制、防循环、管理员权限和审计。
- **角色与频道权限：**自定义角色（名称、颜色和八项权限：频道、成员、移出、邀请、智能体、审核、审计和通话），每人可拥有多个角色；按频道设置写入、表情回应、开启讨论串、邀请和管理权限，支持继承和覆盖；私有频道按人员和角色授权；提供卡片式的“谁可以做什么”面板和频道权限弹窗；所有规则均在服务端校验。
- **工作区管理：**设置、成员、角色、带过期时间和可用次数的受管邀请、频道、自定义表情、带头像和状态的个人资料、收藏，以及管理操作审计。
- **备份、导出和导入：**SQLite 和 `uploads/` 的自动及手动热备份、带事前备份的验证恢复、不含机密信息的可移植工作区 ZIP 导出，以及从 Slack（标准 ZIP）或 Discord（DiscordChatExporter）导入。
- **远程访问：**Cloudflare Tunnel 和 Tailscale Serve/Funnel，带受信任代理、`Secure` cookie、公开 URL、受限的 CORS 和 WebSocket 来源检查。
- **Windows 桌面端：**Tauri 2 应用，内置服务器和 Node.js，数据位于 `%LOCALAPPDATA%\NexoData`，支持系统托盘、单实例、保存下载的原生对话框、在浏览器中打开外部链接、通知和通话。
- **外观：**基于 CSS 令牌的四套自有主题（Papel、Noche、Alto contraste 和 Nexo）、四种强调色（珊瑚、森林绿、金色和紫色）、舒适或紧凑密度、聊天字体大小以及「跟随系统」选项，在**外观设置**中实时预览。偏好按人员保存在服务器端，加载时无闪烁应用（含 Tauri 桌面端）；使用 `pnpm contrast:check` 验证 AA 对比度，并遵循减少动态效果设置。
- **自动更新：**Windows 桌面端使用 Tauri 2 官方 updater 和 GitHub Releases。启动时及每 4 小时检查一次，使用自有对话框显示发布说明、大小和进度，静默安装已签名的更新包，重启时不触碰 `%LOCALAPPDATA%\NexoData`，并可在**设置**或**帮助 → 搜索更新**中手动检查更新和查看当前版本。密钥、发布与回滚指南见 [docs/UPDATES.md](docs/UPDATES.md)。
- **自适应界面：**带快速搜索的侧边栏、命令面板（`Ctrl/Cmd+K`）、键盘快捷键、带次要操作菜单的移动端设计、惰性面板、对话框焦点陷阱和减少动态效果模式。

### 尚未包含的功能

坦白说，Nexo 还是一个 alpha 版。它不包含通话录制、转录或审核、Clips、带持久队列的 workflows、SDK、MCP 服务器、SSO/SCIM、可配置保留策略、工作区之间的联邦、推送通知或基于 Expo 的原生移动应用。Windows 安装程序未签名，因此 SmartScreen 会发出警告。通话以网状方式适用于小群组（最多 6 名参与者，且没有 LiveKit SFU）；笔记中的图片是 URL 链接；文本、Markdown 和 CSV 预览限制为 256 KB，不支持的类型（ZIP、Office、SVG、HTML）提供下载；备份是本地的且未加密；定时消息、提醒和自动化使用单进程调度器。[功能对齐矩阵](docs/PARITY.md)说明了哪些已完成、哪些是部分完成、哪些还缺失。

## 在 Windows 上安装

桌面应用在安装程序内包含了 Node.js、服务器和已编译的 Web 端：使用它无需安装 Node 或 pnpm。

1. 从仓库的 **Releases** 页面下载 `Nexo_0.3.0_x64-setup.exe`（安装程序作为 release 文件附加；不纳入 git 版本控制）。如果你从源代码编译，`pnpm desktop:build` 会将其放在 `releases/Nexo_0.3.0_x64-setup.exe`。
2. 双击运行 `.exe`。如果 Windows SmartScreen 显示“Windows 已保护你的电脑”，请点击**更多信息**，然后点击**仍要运行**。安装程序没有使用付费证书签名；如果你从可信来源下载了该文件，这是预期的提示。
3. 按照向导操作（西班牙语或英语）。安装为当前用户安装，位于 `%LOCALAPPDATA%\Nexo`，不要求管理员权限，并会在桌面和开始菜单创建快捷方式。它也支持使用 `/S` 静默安装。
4. 打开 **Nexo**，创建你的账户和工作区。数据保存在 `%LOCALAPPDATA%\NexoData` 中，并在更新、卸载或重新安装时保留。

- **要求：**64 位 Windows 10 或 11。WebView2 随 Windows 11 和已更新的 Edge 提供；如果缺失，安装程序会下载 Microsoft 的官方 bootstrapper（这种情况下需要网络连接）。
- **文件：**`Nexo_0.3.0_x64-setup.exe`，随 v0.3.0 release 一同附带，还有已签名的 updater 包和 `latest.json`。GitHub 会显示每个附件的大小。
- **校验：**release 说明中没有发布固定的 SHA-256，因为安装程序是在发布时编译的；更新包本身使用 Tauri updater 密钥签名，应用会在安装前进行校验。
- **更新和卸载：**从 0.3.0 起 Nexo 会通过 GitHub Releases 自动更新（0.2.1 不含 updater，因此第一次需要手动安装 0.3.0）。手动更新仍然可用：完全关闭 Nexo（**Nexo → 退出 Nexo**），然后在其上运行新安装程序，数据会保留。要卸载，请使用**已安装的应用**或 `%LOCALAPPDATA%\Nexo\uninstall.exe`；`%LOCALAPPDATA%\NexoData` 不会被自动删除。

桌面端、编译、SmartScreen、更新和卸载的完整指南：[docs/DESKTOP.md](docs/DESKTOP.md) 和 [docs/UPDATES.md](docs/UPDATES.md)。此版本的说明：[docs/releases/0.3.0.md](docs/releases/0.3.0.md)。

## 从源代码启动

要求：**Node.js 24 或更高版本**（使用 `node:sqlite`）和 **pnpm 11**。

```bash
pnpm install
pnpm dev
```

打开 <http://127.0.0.1:5173>。开发服务器监听 `127.0.0.1:4000`，Vite 会代理 `/api` 和 `/ws`。

要试用生产版本：

```bash
pnpm build
pnpm start
```

打开 <http://127.0.0.1:4000>。服务器从同一来源提供已编译的客户端和 API。数据保存在 `./data/nexo.db` 和 `./data/uploads/` 中；你可以用 `NEXO_DATA_DIR` 更改。要配置端口、备份、远程访问或智能体，请将 `.env.example` 复制为 `.env`（Nexo 无需额外配置即可运行）。

项目检查（lint、类型、测试、构建、bundle 预算和测量）：

```bash
pnpm check   # 或其别名 pnpm verify
```

验证始终在你的机器上运行。如果你希望它在每次 commit 前运行，请使用 `git config core.hooksPath .githooks` 启用附带的可选 hook（可用 `git commit --no-verify` 跳过）。

分支与发布：工作分支是 `dev`；更改只能通过从 `dev` 到 `main` 的 pull request 进入 `main`，`main` 只保存稳定版本。发布来自 `main` 上的附注标签（`v0.3.0`、`v0.3.1`…）。请参阅 [CONTRIBUTING.md](CONTRIBUTING.md) 和 [AGENTS.md](AGENTS.md)。

要在 Windows 上编译桌面应用和安装程序，需要 Rust、带“使用 C++ 的桌面开发”的 Visual Studio Build Tools 2022，以及 Windows SDK。然后运行：`pnpm desktop:build`。详情见 [docs/DESKTOP.md](docs/DESKTOP.md)。

### 入门步骤

1. 创建一个账户。系统会创建一个名为“你的名字的工作区”的工作区，并包含 `#general` 频道。
2. 从侧边栏创建公开或私有频道。
3. 打开其他人的个人资料以开始私信对话。
4. 使用**邀请**复制工作区链接。
5. 按 `Ctrl/Cmd + K` 打开命令面板，或按 `?` 查看快捷键。

## 远程使用（Cloudflare Tunnel 和 Tailscale）

Nexo 可以通过 **Cloudflare Tunnel**（`cloudflared`）或 **Tailscale Serve/Funnel** 走出你的电脑，无需打开路由器端口。服务器仅接受来自受信任代理的转发标头，在限流器中使用客户端的真实 IP，在通过真实 HTTPS 到达时将 cookie 标记为 `Secure`，并检查 WebSocket 的来源。

如果隧道运行在同一台机器上，最小配置如下：

```bash
HOST=127.0.0.1
PORT=4000
NEXO_TRUSTED_PROXIES=127.0.0.1,::1
NEXO_PUBLIC_URL=https://nexo.tudominio.com
COOKIE_SECURE=auto
```

使用 `pnpm remote:check` 验证配置，并按照 [docs/REMOTE.md](docs/REMOTE.md) 中的分步指南操作。语音和视频通话还需要一条传输音频和视频的路径：Tailscale 或 coturn；Cloudflare Tunnel 和 Tailscale Funnel 本身不传输 WebRTC。我们在 [docs/CALLS.md](docs/CALLS.md) 中对此进行了说明。

在将 Nexo 暴露到互联网之前，请阅读 [SECURITY.md](SECURITY.md)：此版本不验证电子邮件、不恢复密码，也不加密静态数据。

## 备份、导入和智能体

- **备份和恢复：**每 24 小时自动备份，也可从**管理工作区 → 备份**手动备份，保留策略可配置，使用 `pnpm backup:restore` 进行验证恢复，并可导出可移植的工作区 ZIP。指南见 [docs/BACKUP.md](docs/BACKUP.md)。
- **从 Slack 或 Discord 导入：**从**管理工作区 → 导入**操作，或在空安装中操作；支持事前分析、可取消的进度、警告摘要，导入的用户在收到邀请之前没有访问权限。指南见 [docs/IMPORT.md](docs/IMPORT.md)。
- **ACP 智能体：**在**智能体**中创建一个智能体，复制 token，并使用 `pnpm agent:demo -- --token nexo_ag_…` 连接本地演示，或连接 Claude Code 或 Codex 的适配器。指南见 [docs/AGENTS.md](docs/AGENTS.md)。

## 技术栈

| 层级       | 技术                                                                    |
| ---------- | ----------------------------------------------------------------------- |
| Monorepo   | pnpm workspaces, TypeScript 7, Biome 2                                  |
| 服务器     | Node.js 24、Fastify 5、Zod 4、`node:sqlite`（带 WAL 和 FTS5 的 SQLite） |
| 实时       | 使用 `@fastify/websocket` 的 WebSocket                                  |
| 语音和视频 | 浏览器中的 WebRTC 网状连接，可选 coturn                                 |
| 智能体     | ACP v1（JSON-RPC），自有 WebSocket ↔ stdio 桥接                         |
| 客户端     | React 19、Vite 8、自有 CSS、Manrope 和 Newsreader                       |
| 桌面端     | Tauri 2（Rust 和 WebView2）                                             |
| 测试       | Vitest 5、Biome 和 `tsc --noEmit`；使用 `pnpm check` 进行本地验证       |

现阶段没有 Postgres、Valkey、S3、OpenSearch 或 Docker。该决策见 [ADR 0001](docs/DECISIONS/0001-local-first-sqlite.md)，完整架构见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 文档

- [0.3.0 release 说明](docs/releases/0.3.0.md) 和[变更日志](CHANGELOG.md)
- [Windows 桌面应用](docs/DESKTOP.md)
- [自动更新：密钥、发布与回滚](docs/UPDATES.md)
- [通过 Cloudflare Tunnel 和 Tailscale 远程访问](docs/REMOTE.md)
- [语音和视频通话与 coturn](docs/CALLS.md)
- [文件预览](docs/FILES.md)
- [工作区和频道模板](docs/TEMPLATES.md)
- [备份、恢复和导出](docs/BACKUP.md)
- [从 Slack 和 Discord 导入](docs/IMPORT.md)
- [ACP 智能体](docs/AGENTS.md)
- [架构](docs/ARCHITECTURE.md)
- [产品计划和预算](docs/PLAN.md)
- [与 Slack 的功能对齐矩阵](docs/PARITY.md) 和[路线图](ROADMAP.md)
- [面向代码智能体和贡献者的指南](AGENTS.md)
- [贡献](CONTRIBUTING.md)、[安全](SECURITY.md) 和[行为准则](CODE_OF_CONDUCT.md)

## 许可证和致谢

Nexo 在 **GNU Affero General Public License v3.0 only**（`AGPL-3.0-only`）下分发；请查阅 [LICENSE](LICENSE)。monorepo 中的所有当前代码，包括 `@nexo/acp` 包，都使用该许可证。如果将来 SDK、CLI 和规范作为独立包分离，它们可能会在 **Apache-2.0** 下发布以便于集成，但该决定尚未应用于此仓库。

Nexo 不包含 Slack 的代码、品牌、图标、文本或资源。它与 Slack Technologies 没有隶属关系，也未获得其赞助。兼容性仅限于公开 API 和官方导出。

感谢使这一切成为可能的开源项目：[Node.js](https://nodejs.org)、[SQLite](https://sqlite.org)、[Fastify](https://fastify.dev)、[React](https://react.dev)、[Vite](https://vite.dev)、[Tauri](https://tauri.app)、[Rust](https://www.rust-lang.org)、[Zod](https://zod.dev)、[lucide](https://lucide.dev)、[Manrope](https://fonts.google.com/specimen/Manrope) 和 [Newsreader](https://fonts.google.com/specimen/Newsreader)（SIL Open Font License）、[Vitest](https://vitest.dev)、[Biome](https://biomejs.dev) 和 [pnpm](https://pnpm.io)。也感谢 [DiscordChatExporter](https://github.com/Tyrrrz/DiscordChatExporter) 以及使导出和测试变得容易的开源工具。
