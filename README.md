# SeekCode

SeekCode 是一个基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（`@deepseek-ai/dsh`）的原生 macOS 桌面客户端。

它保留 DSH 官方 Web UI 和 Agent 能力，在此基础上补齐桌面应用所需的运行时封装、进程管理、原生窗口、默认插件、插件市场和 Codex 风格外观。安装后直接打开 `SeekCode.app` 即可使用，不需要另外安装 Node.js、pnpm，也不需要手动运行 `dsh web` 或一直保留浏览器标签页。

> SeekCode 是建立在 DeepSeek Harness 之上的独立项目，并非 DeepSeek 官方桌面客户端。DSH 本身的功能归上游项目所有；下文会明确区分“官方能力”和“SeekCode 新增能力”。

## 界面预览

SeekCode 默认启用 Codex 风格外观，浅色与深色主题均内置在 `seekcode-codex-theme` 插件中，可在“设置 → 外观”里实时切换。

| 浅色主题 | 深色主题 |
| --- | --- |
| ![浅色主界面](assets/light-1.webp) | ![深色主界面](assets/dark-1.webp) |
| ![浅色会话界面](assets/light-2.webp) | ![深色会话界面](assets/dark-2.webp) |

## 这个仓库做了什么

这个仓库把 DSH 的 Web profile、固定版本的 Node.js 和一组默认插件打包进 Tauri 2 + Rust 桌面壳：

```text
SeekCode.app
├─ Tauri / Rust 原生壳
│  ├─ macOS 窗口、菜单、单实例和生命周期
│  └─ HarnessSupervisor：启动、检查、重启和关闭 DSH
├─ Node.js 22.19.0 sidecar
├─ @deepseek-ai/dsh 0.1.0-rc.6
├─ DSH Web UI（WKWebView）
└─ 4 个默认插件
   ├─ dsh-better-sidebar
   ├─ dsh-global-rules
   ├─ dshmarket
   └─ seekcode-codex-theme
```

应用启动时，Rust 壳通过内置 Node.js 运行：

```text
dsh --profile web --port 0 --host 127.0.0.1
```

DSH 只监听本机回环地址，端口由操作系统自动分配。SeekCode 等待服务通过健康检查后再创建窗口并加载 Web UI，因此不会占用固定的 `3080` 端口，也不会与浏览器中单独运行的 `dsh web` 发生端口冲突。

## DSH 官方提供的能力

以下能力来自本仓库锁定的官方 `@deepseek-ai/dsh 0.1.0-rc.6`，不是 SeekCode 重新实现的：

- 完整的 DSH Web UI、工作区和持久化会话；
- Agent、Agent Preset、Persona、Plan、Goal、Workflow、Todo 和上下文压缩；
- 文件读取、搜索、编辑，以及 Bash、PowerShell、终端、Web 等工具；
- Skills、MCP、子代理、后台 Job、定时任务等扩展能力；
- 模型与 Provider 配置、凭据管理、Token 统计和会话引用；
- 基于 profile、bundle 和 `cordis.patch.yml` 的组合式配置；
- 官方插件管理命令，以及 Web、Headless 等运行模式。

SeekCode 当前只托管官方的 `web` profile。Headless CLI、Python SDK 和其他自定义 profile 仍属于 DSH 官方使用方式，不是这个桌面 App 的入口。

SeekCode 不会替用户预设模型、Provider 或 API Key，也不会改变 DSH 自身的 Agent 权限策略；这些仍在 DSH 的设置中由用户配置。

## SeekCode 在官方版之外增加了什么

### 1. 开箱即用的原生 macOS App

- 把 DSH Web UI 放入 WKWebView，不需要手动启动服务或打开浏览器；
- 提供 Overlay 标题栏、原生红绿灯、窗口拖拽区域和 macOS Sidebar 磨砂玻璃；
- 提供完整的 macOS 菜单：Settings、Reload、Force Reload、DevTools、缩放、Restart Harness、打开 DSH Home、打开 Harness 日志；
- 单实例运行，外部链接交给系统浏览器；
- 默认窗口为 `1280 × 840`，最小窗口为 `960 × 600`；窗口重建时保留位置和大小。

### 2. 内置且隔离的运行环境

- 内置并严格锁定 Node.js `22.19.0`，不依赖系统 Node、Homebrew 或用户的 shell `PATH`；
- 使用 DSH 随附的 pnpm，并把内置工具目录放到 Harness 的 `PATH` 最前面；
- Node 官方归档使用固定 SHA-256 校验，失败时立即停止，不会静默改用“最新 22.x”；
- Release 将 DSH 压缩为可复现的 `dsh-runtime.tar.gz`，首次启动校验后原子解压，后续直接复用；
- Harness 成功启动后才清理旧运行时，并保留一个最近版本作为回退；
- 运行时 manifest 记录 SeekCode、DSH、Node、pnpm、默认插件、平台、架构和归档摘要。

运行时位于：

```text
~/Library/Application Support/com.seekcode.app/runtime/
```

这里是 SeekCode 私有的可写应用数据目录，不是系统级安装，也不会修改全局 Node/npm/pnpm。

### 3. DSH 进程托管和故障恢复

- DSH 作为独立子进程运行，Harness 崩溃不会直接带崩桌面壳；
- 启动后先解析实际 URL，再轮询 HTTP 健康状态；
- 异常退出后按 `1s / 2.5s / 6s` 退避自动重启，最多 3 次；
- 手动退出或重启时先发送 `SIGTERM`，超时后才使用 `SIGKILL`；
- Harness 日志统一写入 `~/Library/Application Support/com.seekcode.app/logs/harness.log`；
- macOS 26/27 beta 上不复用已导航过的 WKWebView；Harness 重启时销毁并重建窗口，规避二次加载导致的 WebKit 异常。

### 4. DSH Home 并发保护

SeekCode 默认继续使用官方数据目录 `~/.dsh`，因此原有会话、凭据、设置和插件都可以复用。

同时，SeekCode 会持有 `$DSH_HOME/.seekcode.lock` 的内核级非阻塞文件锁：

- 第二个使用相同 DSH Home 的 SeekCode 进程会拒绝启动；
- 进程退出或崩溃后锁由操作系统自动释放；
- 不依赖可能残留的 PID 文件。

外部 `dsh` CLI 不会获取 SeekCode 的锁。需要同时运行 CLI 和 App 时，请为其中一个实例设置独立的 `DSH_HOME`，不要让两个 Harness 实例并发写同一份数据。

### 5. 四个默认插件

SeekCode 在 DSH Web profile 启动前注入以下插件。它们随 App 打包，清空 `~/.dsh` 后首次离线启动仍能获得同一组基础能力。

| 插件 | 当前版本 | SeekCode 默认提供的能力 |
| --- | --- | --- |
| [`dsh-better-sidebar`](https://github.com/omdsh-dev/DSH-better-sidebar) | `0.12.2` | 右侧栏与底部工作台，包含文件浏览/编辑、终端、Git、浏览器、子代理和文件预览等视图 |
| [`dsh-global-rules`](https://github.com/badai147/dsh-global-rules) | `0.1.0` | 在设置中直接编辑 `~/.dsh/AGENTS.md` 全局规则 |
| [`dshmarket`](https://github.com/dsh-market/dsh-market) | `1.5.0` | 在设置中浏览、搜索、安装、更新和卸载社区插件与主题 |
| `seekcode-codex-theme` | `0.1.0` | SeekCode 自研的 Codex 风格主题、原生透明侧边栏、字体和会话统计设置 |

默认插件采用“App 管理软链接、用户安装优先”的策略：

- App 创建的软链接会随 SeekCode 更新到内置版本；
- 如果同名插件已经是用户自行安装的真实目录，SeekCode 会保留它，不覆盖、不降级；
- 旧版 `seekcode-market` 和 `seekcode-sidebar-glass` 注入会在升级时清理。

### 6. 插件市场的桌面适配

打开 DSH 设置中的“插件市场”即可使用社区插件目录，支持搜索、分类、排序、一键安装/卸载、更新检测和主题切换。

`dshmarket` 官方的一键重启会启动一个脱离当前进程的 Harness。由于 SeekCode 已经负责进程托管，这样会产生两个共用同一 DSH Home 的实例，因此 SeekCode 默认注入：

```yaml
allowRestart: false
```

需要重启才能生效的插件，请使用菜单 **Harness → Restart Harness**（`⌘⇧R`）。

### 7. SeekCode Codex 风格主题

`seekcode-codex-theme` 由本仓库维护，负责网页层的透明、配色和外观设置，并与原生 `NSVisualEffectView` 共同形成侧边栏磨砂玻璃效果。

可在“设置 → 外观”中实时调整：

- 系统默认、苹方、SF Pro 或等宽字体；
- 小（13px）、中（14px）、大（16px）字号，并显示临时效果预览；
- 会话统计整行，或分别控制轮次、耗时、速度、缓存和 Token；
- 浅色/深色侧边栏颜色、不透明度和右侧分割线。

这些选项保存在 Web UI 的 `localStorage` 中，修改后立即生效，不需要重启 Harness。

### 8. 应用内自动更新

SeekCode 使用 Tauri 2 官方 Updater，并以 GitHub Release 中的 `latest.json` 作为更新源：

- Harness 首次健康启动后在后台检查一次更新；网络不可用时不会打扰用户；
- 可通过 **SeekCode → Check for Updates…** 随时手动检查；
- 发现新版本后由用户确认下载和安装，不会静默替换 App；
- 更新包必须通过内置公钥的 minisign 签名验证，验签不可关闭；
- 安装前先优雅停止 Harness，安装完成后自动重启 SeekCode；
- DMG 仍用于首次安装，应用内更新使用 GitHub Release 中单独的 `SeekCode.app.tar.gz`。

更新源固定为：

```text
https://github.com/woolson/seek-code-desktop/releases/latest/download/latest.json
```

## SeekCode 当前默认设置

| 项目 | 默认值 |
| --- | --- |
| DSH | `@deepseek-ai/dsh 0.1.0-rc.6` |
| Node.js | `22.19.0`，App 内置 |
| Profile | `web` |
| 监听地址 | `127.0.0.1` |
| 端口 | `0`，由操作系统自动分配 |
| DSH Home | `~/.dsh` |
| App 数据目录 | `~/Library/Application Support/com.seekcode.app` |
| 窗口 | `1280 × 840`，最小 `960 × 600` |
| 标题栏 | Overlay，红绿灯位置 `(16, 24)` |
| 主题字体 | 系统默认字体，14px（中） |
| 侧边栏浅色背景 | `#eef1f3`，28% 不透明度 |
| 侧边栏深色背景 | `#121418`，30% 不透明度 |
| 分割线 | 0.5px；浅色 16%，深色 32% 可见度 |
| 会话统计 | 默认显示全部分组 |
| 市场自重启 | 关闭，改用 App 菜单重启 |
| App 更新 | 首次启动后自动检查，也可从 SeekCode 菜单手动检查 |
| 最低 macOS | macOS 12.0 |
| 当前发布架构 | Apple Silicon / arm64 |

## 快速开始

开发环境需要 Node.js `>=22.19`、npm、Rust 和 Cargo。

```bash
npm install        # 安装 Tauri CLI
npm run setup      # 下载 Node sidecar，安装 DSH 和三个第三方默认插件
npm start          # setup 后启动 tauri dev
```

首次构建 Rust 依赖通常需要几分钟，之后会使用增量缓存。

如未安装 Rust：

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

## 构建与验证

```bash
npm run smoke        # Debug 构建并执行带截图的自动冒烟测试
npm run pack         # 生成 SeekCode.app
npm run dist         # 生成 SeekCode.app 和 arm64 DMG
npm run dist:arm64   # 显式构建 aarch64-apple-darwin
```

冒烟模式会等待页面加载、通过 WKWebView `takeSnapshot` 截图、输出状态 JSON 并退出，默认截图路径为 `/tmp/seekcode-smoke.png`，不需要屏幕录制权限。

`npm run dist` 会先准备私有运行时，再构建 `.app`，最后通过 `create-dmg` 和 `hdiutil` 生成带背景图、Applications 快捷方式和自定义卷图标的 DMG。

启用 Updater 后，正式构建必须提供长期更新签名私钥。`.env` 文件不会生效：

```bash
export TAURI_SIGNING_PRIVATE_KEY="$HOME/.tauri/seekcode-updater.key"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="<私钥口令>"
npm run dist
```

本机发布推荐使用与 VibeGo 同样的单入口流程。它会从 macOS 钥匙串读取口令，核对三个版本源和受版本控制的公钥，然后依次构建、签名并验证全部产物：

```bash
npm run release:build
```

构建完成后需要把以下四个文件上传到同一个 `v<版本号>` GitHub Release：

```text
src-tauri/target/release/bundle/dmg/SeekCode_<版本>_aarch64.dmg
src-tauri/target/release/bundle/macos/SeekCode.app.tar.gz
src-tauri/target/release/bundle/macos/SeekCode.app.tar.gz.sig
src-tauri/target/release/bundle/latest.json
```

私钥和口令都不能提交到仓库。尤其不要丢失私钥：旧版本内置了对应公钥，换一对密钥后将无法继续验证后续更新。

未配置 Developer ID 时只能得到本机开发/测试产物。正式分发仍需要 Apple Developer ID 签名和公证。

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `SEEKCODE_DSH_HOME` | 覆盖 Harness 的 `$DSH_HOME`，默认 `~/.dsh` |
| `SEEKCODE_APP_DATA_DIR` | 覆盖运行时、日志等 App 数据目录，主要用于隔离测试 |
| `SEEKCODE_SMOKE=1` | 启用自动冒烟模式 |
| `SEEKCODE_SCREENSHOT=<path>` | 指定冒烟截图路径，默认 `/tmp/seekcode-smoke.png` |
| `SEEKCODE_TITLEBAR=default` | 使用系统默认标题栏，代替 Overlay 标题栏 |
| `SEEKCODE_SNAPSHOT_WKWEBVIEW=0` | 截图改用 `screencapture -l` |
| `DSH_TELEMETRY_DISABLED` | 原样传给 DSH；任意非空值关闭官方遥测 |

## 数据和目录

```text
~/.dsh/
├─ profiles/web/                       DSH Web profile 与插件登记
├─ sessions / settings / storages      DSH 官方数据
├─ .credentials.yaml                   DSH 凭据
└─ .seekcode.lock                      SeekCode 并发锁

~/Library/Application Support/com.seekcode.app/
├─ runtime/                            校验并解压后的私有 DSH 运行时
├─ bin/                                内置 pnpm shim
├─ patches/dshmarket.yml               禁用市场自重启的覆盖配置
└─ logs/harness.log                    Harness 与 supervisor 日志
```

## 仓库结构

```text
src-tauri/
  src/
    main.rs               窗口、菜单事件、生命周期、插件注入和冒烟模式
    harness.rs            DSH 子进程监督器与健康检查
    runtime.rs            Release 运行时校验、原子解压、复用和清理
    dsh_home_lock.rs      DSH Home 内核文件锁
    menu.rs               原生 macOS 菜单
  resources/
    default-plugins/      三个第三方默认插件的锁定清单
    seekcode-codex-theme/ SeekCode 自研主题插件
    runtime-bundle/       Release 压缩运行时与 manifest
  binaries/               Node sidecar，由 setup 生成
  icons/                  macOS/Windows/iOS/Android 图标资源
scripts/
  fetch-node.mjs          下载并校验固定版本 Node.js
  install-dsh.mjs         安装开发用 DSH 资源树
  install-default-plugins.mjs 安装锁定的第三方默认插件
  prepare-runtime.mjs     裁剪、验证并压缩 Release 运行时
  make-dmg.mjs            生成 DMG
  make-updater-json.mjs   生成 GitHub Release 使用的 latest.json
assets/                   App 与 DMG 图标、DMG 背景资源、界面预览截图（WebP）
web/index.html            Harness 启动等待页
```

## 常见问题

### 能否和命令行 `dsh web` 同时运行？

端口可以共存，但不要共用同一个 `~/.dsh`。外部 CLI 不遵守 SeekCode 的 `.seekcode.lock`，两个 Harness 同时写同一份会话和存储可能造成冲突。请通过 `SEEKCODE_DSH_HOME` 隔离其中一个实例。

### 插件安装后为什么没有立即生效？

纯客户端插件通常刷新页面即可；包含 Host 部分的插件可能需要重启。请使用 **Harness → Restart Harness**，不要另外在终端启动第二个 DSH。

### 为什么插件市场里不能点击一键重启？

这是 SeekCode 的安全默认值。市场的 detached restart 会绕过 App 的 supervisor，并可能产生两个共用 DSH Home 的 Harness 进程。

### 首次启动为什么较慢？

Release 第一次启动会校验并解压 DSH 运行时，Harness 随后还需要加载官方组件和默认插件。以后会直接复用已完成的运行时目录。

### 为什么构建产物只有 arm64？

当前 Node sidecar、原生依赖裁剪和 DMG 流程面向 Apple Silicon。Intel 版需要在对应架构上准备 Node sidecar 和原生预编译依赖后重新构建。

### `npm start` 提示缺少 `node-aarch64-apple-darwin`

先运行 `npm run setup`。下载成功的 Node 归档会缓存在 `.cache/node/`，后续可以复用。

## License

MIT
