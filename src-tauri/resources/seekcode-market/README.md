# seekcode-market

SeekCode 预装的 DSH 插件市场。清单来自
[awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)(社区精选
列表,354+ 插件),支持搜索、分类、排序、一键安装。

## 功能

- **入口**:侧边栏底部「设置」按钮上方(与 Cordis 面板并列),以及设置面板内「插件市场」区块。
- **安装**:点击「安装」→ 后台执行 `dsh plugin --profile web add <包名>`(npm 名或 `github:owner/repo`)→ 自动重启 Harness → 界面自动刷新,插件即刻生效。
- **已安装检测**:与 profile 的 package.json 依赖比对,已装的插件显示 ✓。

## 服务端路由(同源)

| 路由 | 说明 |
| --- | --- |
| `GET /seekcode-market/registry` | 从 GitHub 拉取并合并 README(中/英)+ `data/npm-map.json` + `data/stars.json`,内存缓存 1 小时 |
| `GET /seekcode-market/installed` | 当前 profile 的社区插件依赖 |
| `POST /seekcode-market/install` | 校验清单 → 执行安装(仅接受同源 POST) |

## 工作原理

SeekCode 壳层在启动 Harness 前把本插件注入 `$DSH_HOME`:

1. 在 `$DSH_HOME/profiles/node_modules/` 建 `seekcode-market` 符号链接,指向 App 资源目录(与 dsh 官方插件的 flat-fallback 解析机制一致);
2. 在 `$DSH_HOME/profiles/web/cordis.patch.yml`(用户补丁层)追加 `insert` 条目。

因此无需 pnpm 安装,App 升级即可更新市场插件本体;卸载时删除符号链接与补丁条目即可。
