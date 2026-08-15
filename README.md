# SeekCode

SeekCode 是一个原生 macOS 桌面应用，把 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（[`@deepseek-ai/dsh`](https://www.npmjs.com/package/@deepseek-ai/dsh)）装进一个 Tauri 壳里：打开 App，就是完整的 DSH Web UI（会话、Agent、工具、Goal、Workflow、设置……），不需要再开浏览器标签页。

```
┌────────────────────────────────────────────────────────┐
│  SeekCode.app (Tauri 2 + Rust)                         │
│  ┌────────────────────────────┐                         │
│  │  WKWebView                 │  ── loads ──┐          │
│  │  (DSH web UI, Overlay 栏)  │              │          │
│  └────────────────────────────┘              ▼          │
│  Rust shell (src-tauri)            http://127.0.0.1:P  │
│  └─ HarnessSupervisor ── spawn ─▶ node (sidecar 22.x)  │
│      (SIGTERM/SIGKILL 管理)       dsh --profile web     │
│                                   ~/.dsh data & sessions│
└────────────────────────────────────────────────────────┘
```

## 工作原理

- **Harness 作为子进程运行**：`src-tauri/src/harness.rs` 用随 App 打包的 Node.js sidecar（`npm run setup` 从 nodejs.org 下载，22.x，支持 `node:sqlite`）执行 `@deepseek-ai/dsh/lib/bin.js --profile web --port 0 --host 127.0.0.1`。端口由 OS 分配（`--port 0`），harness 启动后在 stdout 打印 `dsh web: http://127.0.0.1:<port>`，Rust 壳解析该 URL 并做健康检查（TCP 轮询 HTTP 200，跟随重定向）后才让窗口跳转——永不与浏览器里已有的 3080 实例冲突。
- **数据完全复用 `~/.dsh`**：会话、凭据、设置、storages 都与 `dsh` CLI 共用同一份（可用 `SEEKCODE_DSH_HOME` 指到别处）。
- **崩溃隔离 + 自动重启**：harness 意外退出时按 1s / 2.5s / 6s 退避重启，最多 3 次，之后弹窗报错（Quit / Try Again）；日志写在 `~/Library/Application Support/com.seekcode.app/logs/harness.log`。
- **原生壳**：Overlay 标题栏（红绿灯浮在页面上）、完整 macOS 菜单（Reload / DevTools / 缩放 / 重启 Harness / 在 Finder 中打开 DSH Home）、单实例锁、外链交给系统浏览器。
- **内置插件市场**：侧边栏「设置」按钮上方有一个「插件市场」入口（设置面板内也有同名区块）。清单实时读取 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)（354+ 社区插件，含中文描述 / 分类 / star / npm 名），点击「安装」→ 自动执行 `dsh plugin --profile web add <包名>` → 自动重启 Harness → 界面自动刷新，插件即刻生效——全程无需命令行。
- **进程模型**：Rust 壳只负责窗口与生命周期；supervisor 线程持有 harness 子进程，退出时先 SIGTERM、5 秒后 SIGKILL，保证会话数据落盘。

## 快速开始

```bash
npm install        # 安装 @tauri-apps/cli
npm run setup      # 下载 Node sidecar + 安装 dsh 资源到 src-tauri/resources/dsh
npm start          # 开发模式启动（= npm run setup && tauri dev）
```

> 首次运行 `tauri dev`/`tauri build` 时 Rust 会编译全部依赖（几分钟），之后走增量缓存。
> Rust 工具链：`curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`。

环境变量：

| 变量 | 作用 |
| --- | --- |
| `SEEKCODE_DSH_HOME` | 指定 harness 的 `$DSH_HOME`（默认 `~/.dsh`） |
| `SEEKCODE_SMOKE=1` | 冒烟模式：加载完成、截图、打印状态 JSON 后退出 |
| `SEEKCODE_SCREENSHOT=<path>` | 冒烟模式的截图保存路径（默认 `/tmp/seekcode-smoke.png`） |
| `SEEKCODE_TITLEBAR=default` | 用系统默认标题栏替代 Overlay |
| `SEEKCODE_SNAPSHOT_WKWEBVIEW=0` | 冒烟截图强制走 `screencapture -l`（默认用 WKWebView takeSnapshot，无需屏幕录制权限） |
| `DSH_TELEMETRY_DISABLED` | 透传给 harness（隐私开关，任意非空值即关闭遥测） |

### 冒烟测试

```bash
npm run smoke
# → {"ok":true,"url":"http://127.0.0.1:55403",...,"screenshot":"/tmp/seekcode-smoke.png"}
```

截图走 WKWebView `takeSnapshot`（等价 Electron 的 `capturePage`，无需屏幕录制权限）。

## 打包 macOS App

```bash
npm run icon         # 重新生成 build/icon.png + src-tauri/icons（纯 Node + tauri icon）
npm run pack         # 产出未签名/未压缩的 src-tauri/target/release/bundle/macos/SeekCode.app
npm run dist         # 产出 .app + dmg 安装包（arm64）
npm run dist:arm64   # 同上，显式指定 aarch64-apple-darwin
```

说明：

- **Node sidecar**：`scripts/fetch-node.mjs` 下载官方 Node（默认取本机 `node --version`，可用 `NODE_VERSION` 覆盖）到 `src-tauri/binaries/node-aarch64-apple-darwin`，`tauri.conf.json` 的 `bundle.externalBin` 会把它装进 `SeekCode.app/Contents/MacOS/node`。
- **dsh 资源**：`scripts/install-dsh.mjs` 把 `@deepseek-ai/dsh`（版本取自 package.json）连同依赖装进 `src-tauri/resources/dsh`（`--omit=dev`，原生预编译包保持 Node ABI 原样），`bundle.resources` 打包进 `Contents/Resources/resources/dsh`；profile-boot 在 `$DSH_HOME/profiles` 里建的是真实目录符号链接，不受虚拟文件系统影响。
- **dmg 由 hdiutil 生成**（`scripts/make-dmg.mjs`）：Tauri 内置的 create-dmg 依赖 AppleScript 驱动 Finder 排版，在新版 macOS 上会超时失败（AppleEvent 超时 -1712），故 `dist` 只打 .app、再用 hdiutil 直接压缩成 dmg（无 Finder 背景图，可正常安装使用）。
- **不要给 `profile.release` 开 `lto`/`strip`**：此工具链（rustc 1.97 / macOS 27）下会损坏 proc-macro dylib，导致 `tauri build` 报 “can't find crate for tauri_macros”。
- 未配置签名证书时跳过签名（本机自用足够；正式分发请在 macOS 开发者账号下签名+公证）。
- 本机是 Apple Silicon：产物为 arm64。如需 Intel 版，在 Intel 机器上重复本流程（sidecar 与原生预编译包需对应架构）。

## 目录结构

```
src-tauri/
  src/
    main.rs        Rust 壳：窗口、菜单事件、生命周期、冒烟模式、WKWebView 截图
    harness.rs     DSH 子进程监督器：spawn、URL 解析、健康检查、SIGTERM/SIGKILL、退避重启
    menu.rs        原生 macOS 菜单
  tauri.conf.json  Tauri 配置（窗口无静态声明，运行时创建）
  capabilities/    IPC 权限（当前未用 JS 侧 API）
  binaries/        Node sidecar（npm run setup 生成，git 忽略）
  resources/dsh/   dsh 及其依赖（npm run setup 生成，git 忽略）
  resources/seekcode-market/   内置插件市场（随 App 打包，启动时注入 web profile）
  icons/           tauri icon 生成的图标
web/
  index.html       “Starting DeepSeek Harness…” 启动页（frontendDist）
scripts/
  fetch-node.mjs   下载 Node sidecar（校验 SHASUMS256.txt）
  install-dsh.mjs  安装 dsh 资源树
  make-dmg.mjs     hdiutil 生成 dmg
  make-icon.mjs    纯 Node 图标生成器（渐变圆角方块 + ❯_ 终端提示符）
build/
  icon.png         1024×1024 应用图标源
```

## 常见问题

- **和 `dsh web`（3080）同时开**：端口不会冲突（App 每次启动自动占用一个空闲端口），但**不要**让两个 harness 实例同时使用同一个 `~/.dsh`（会话/存储是单实例的）——想同时跑，用 `SEEKCODE_DSH_HOME` 给 App 一个独立的 home。
- **插件市场安装失败 / 纯前端插件**：安装通过 pnpm 下载解析（首次可能 1–3 分钟）；清单里极少数「纯前端」插件（只有 `dsh.client` 没有服务端 bundle）会被预检拦截并提示改用命令行 `dsh plugin --profile web add <包名>`。
- **窗口顶部被红绿灯挡住**：换 `SEEKCODE_TITLEBAR=default npm start` 对比，或调整 `src-tauri/src/main.rs` 里的 `traffic_light_position`。
- **首次启动慢**：harness 要加载全部插件（几十个包），1–3 秒属正常；启动窗口会先显示深色启动页。
- **`npm start` 报 `node-aarch64-apple-darwin` 缺失**：先 `npm run setup`（网络受限时把下载好的二进制放进 `.cache/node/` 会复用）。
- **Rust 编译慢/报网络错误**：crate 缓存在 `~/.cargo/registry`；国内网络可在 `~/.cargo/config.toml` 配置镜像源（如 rsproxy.cn）。
- **macOS 26/27（beta）上加载第二个页面崩溃**：这是 WKWebView 在这些系统版本上的已知不稳定问题（"Rust cannot catch foreign exceptions"）。SeekCode 已规避：窗口在 harness 就绪后才创建、首载就是 harness UI；重启 harness 时销毁并重建窗口而非原地 navigate。
