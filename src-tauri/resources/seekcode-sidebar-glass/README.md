# seekcode-sidebar-glass

SeekCode 自带的 DSH 客户端插件：给左侧会话侧边栏加毛玻璃（backdrop blur）效果。

- `body` 铺一层极淡的对角渐变 + 左下角品牌色微光，作为磨砂层的背景；
- AppFrame 的 frame 层透明化，让渐变可见；
- 侧边栏列（AppFrame 第 1 列）加磨砂层，填充色通过
  `--dsw-specific-sidebar-fill` 改为半透明，保留原生 1px 分隔线。模糊
  效果放在该列的 `::before` 伪元素上，而不是列本身：带
  `backdrop-filter`/`filter`/`transform` 的元素会成为其
  `position:fixed` 后代的包含块，而设置弹窗与插件市场浮层都渲染在
  侧边栏 DOM 内（无 portal）——若把滤镜加在列上，两个全屏浮层都会被
  困在侧边栏窄条里。伪元素带 `z-index: -1`，画在侧边栏内容之下：
  只模糊背景（body 渐变 + 半透明填充），内容保持清晰，fixed 后代仍
  相对视口定位；
- 内层 `SidebarRoot` 与列填充重复，置透明避免双层叠透；
- 明暗主题各一套配色；不支持 `backdrop-filter` 时回退为原实色。

纯客户端插件（无服务端逻辑、无构建步骤）。启用方式与 `seekcode-market`
相同：symlink 进 `~/.dsh/profiles/web/node_modules/`，并在 profile 的
`package.json` 里登记依赖与 `dsh.profile.bundles` 条目，重启 Harness 生效。
