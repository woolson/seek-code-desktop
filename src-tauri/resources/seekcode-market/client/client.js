// seekcode-market client: registers
//   - a "Plugin Market" button in the sidebar footer (above the Settings
//     button — `sidebar.footer.action` renders directly above
//     `sidebar.settings`),
//   - a full-screen market page (catalog from the awesome-dsh-plugin GitHub
//     repo via the host's /seekcode-market/* routes),
//   - a "Plugin Market" settings section,
//   - a post-restart toast confirming what was installed.
//
// Hand-authored CJS bundle (no build step); the only externals are the loader
// module table's `react` and `react-dom`.

window.__ModuleLoader__.load({ id: "seekcode-market", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;

const React = require('react')
const h = React.createElement
const { createPortal } = require('react-dom')
const { useState, useEffect, useMemo, useCallback } = React

const NS = 'seekcode-market'

const zhCats = { ui: 'UI 增强', theme: '主题与外观', session: '会话与消息', memory: '记忆', tools: '工具与能力', skill: '技能包', workflow: '工作流与自动化', notify: '通知与集成', model: '模型与账号接入', dev: '开发与运行时', fun: '娱乐' }
const enCats = { ui: 'UI Enhancements', theme: 'Themes', session: 'Sessions', memory: 'Memory', tools: 'Tools', skill: 'Skills', workflow: 'Workflow', notify: 'Notifications', model: 'Models', dev: 'Dev & Runtime', fun: 'Fun' }

/** UI language from the browser; falls back to English. */
function uiLang() {
  const l = (typeof navigator !== 'undefined' && navigator.language || '').toLowerCase()
  return l.startsWith('zh') ? 'zh' : 'en'
}

const zh = {
  nav: '插件市场',
  subtitle: '从 awesome-dsh-plugin 精选列表发现、安装社区插件',
  tabDiscover: '发现',
  tabInstalled: '已安装',
  searchPh: '搜索插件：通知、终端、记忆…',
  searchPhInstalled: '搜索已安装插件…',
  all: '全部',
  sortHot: '最热',
  sortNew: '最新',
  install: '安装',
  installing: '安装中…',
  installedBadge: '✓ 已安装',
  notOnNpm: '未发布到 npm',
  installFail: '安装失败',
  loadFail: '插件目录加载失败',
  retry: '重试',
  loading: '正在加载插件目录…',
  empty: '没有匹配的插件',
  emptyInstalled: '还没有安装任何社区插件，去「发现」看看吧',
  stars: '★',
  installHint: '首次安装需下载并解析依赖，大插件可能要 1–3 分钟',
  refresh: '刷新',
  uninstall: '卸载',
  uninstalling: '卸载中…',
  uninstallFail: '卸载失败',
  builtinBadge: '内置',
  uninstalledNote: '已卸载 {name}。重启 Harness 后插件才会从运行中移除',
  restartNow: '立即重启',
  restarting: '正在重启 Harness…',
  restartingHint: '安装完成，正在重启 Harness 使插件生效…',
  restartManually: '安装完成。请重启 DeepSeek Harness 使插件生效',
  toastReady: '已安装并已生效',
  gotIt: '知道了',
  close: '关闭',
  source: '源码',
}

const en = {
  nav: 'Plugin Market',
  subtitle: 'Discover and install plugins from the awesome-dsh-plugin list',
  tabDiscover: 'Discover',
  tabInstalled: 'Installed',
  searchPh: 'Search plugins: notify, terminal, memory…',
  searchPhInstalled: 'Search installed plugins…',
  all: 'All',
  sortHot: 'Top',
  sortNew: 'New',
  install: 'Install',
  installing: 'Installing…',
  installedBadge: '✓ Installed',
  notOnNpm: 'not on npm',
  installFail: 'Install failed',
  loadFail: 'Failed to load the catalog',
  retry: 'Retry',
  loading: 'Loading the catalog…',
  empty: 'No plugins match',
  emptyInstalled: 'No community plugins installed yet — browse the Discover tab',
  stars: '★',
  installHint: 'First installs download and resolve dependencies — large plugins can take 1-3 minutes',
  refresh: 'Refresh',
  uninstall: 'Uninstall',
  uninstalling: 'Uninstalling…',
  uninstallFail: 'Uninstall failed',
  builtinBadge: 'Built-in',
  uninstalledNote: 'Uninstalled {name}. Restart the Harness to remove it from the running session',
  restartNow: 'Restart now',
  restarting: 'Restarting the Harness…',
  restartingHint: 'Installed — restarting the Harness to activate…',
  restartManually: 'Installed. Restart DeepSeek Harness to activate',
  toastReady: 'installed and live',
  gotIt: 'Got it',
  close: 'Close',
  source: 'Source',
}

const CSS = `
.skm-root{height:100%;display:flex;flex-direction:column;min-width:0;color:var(--dsw-alias-label-primary,#1f2328)}
.skm-head{padding:2px 4px 12px}
.skm-title{font-size:16px;font-weight:700;margin:0;display:flex;align-items:center;gap:8px}
.skm-sub{font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280);margin-top:2px}
.skm-search{margin-top:12px}
.skm-search input{width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:8px;padding:8px 12px;font-size:13px;background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;outline:none;font:inherit}
.skm-search input:focus{border-color:var(--dsw-alias-brand-primary,#4f6ef7)}
.skm-body{flex:1;overflow-y:auto;padding:12px 4px 24px}
.skm-cats{display:flex;gap:6px;flex-wrap:wrap;position:sticky;top:-13px;z-index:5;background:var(--dsw-alias-bg-layer-1,#fff);padding:10px 0;margin:-10px 0 6px;align-items:center}
.skm-sort{margin-left:auto;display:flex;gap:2px;background:var(--dsw-alias-bg-layer-2,#f3f4f6);border-radius:8px;padding:2px;flex-shrink:0}
.skm-sort button{border:none;background:none;font:inherit;font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280);padding:3px 10px;border-radius:6px;cursor:pointer}
.skm-sort button.on{background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.skm-chip{font:inherit;font-size:12px;border:1px solid var(--dsw-alias-border-l1,#e5e7eb);background:var(--dsw-alias-bg-layer-1,#fff);border-radius:99px;padding:3px 11px;cursor:pointer;color:var(--dsw-alias-label-secondary,#6b7280)}
.skm-chip.on{background:var(--dsw-alias-button-primary-fill,#4f6ef7);border-color:var(--dsw-alias-button-primary-fill,#4f6ef7);color:var(--dsw-alias-label-primary-foreground,#fff)}
.skm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px}
.skm-card{background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:10px;padding:12px 14px;display:flex;flex-direction:column;gap:6px}
.skm-row1{display:flex;align-items:center;gap:9px;min-width:0}
.skm-av{width:32px;height:32px;border-radius:8px;display:grid;place-items:center;font-weight:700;color:#fff;font-size:14px;flex-shrink:0}
.skm-nm{font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.skm-owner{font-size:11px;color:var(--dsw-alias-label-secondary,#9ca3af)}
.skm-desc{font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280);line-height:1.55;min-height:2.4em}
.skm-foot{display:flex;align-items:center;gap:8px;margin-top:2px}
.skm-cat{font-size:10px;color:var(--dsw-alias-label-secondary,#9ca3af);border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:99px;padding:1px 8px}
.skm-star{font-size:11px;color:var(--dsw-alias-label-secondary,#9ca3af)}
.skm-grow{flex:1}
.skm-src{font-size:11px;color:var(--dsw-alias-label-secondary,#9ca3af);text-decoration:none}
.skm-src:hover{color:var(--dsw-alias-brand-primary,#4f6ef7)}
.skm-btn{border:none;border-radius:7px;padding:5px 14px;font:inherit;font-size:12px;cursor:pointer;font-weight:600}
.skm-btn.install{background:var(--dsw-alias-button-primary-fill,#4f6ef7);color:var(--dsw-alias-label-primary-foreground,#fff)}
.skm-btn.busy{opacity:.65;cursor:default}
.skm-btn.done{background:transparent;color:var(--dsw-alias-state-success-primary,#16a34a);cursor:default}
.skm-loading{display:flex;flex-direction:column;align-items:center;gap:12px;padding:48px;color:var(--dsw-alias-label-secondary,#9ca3af);font-size:13px}
.skm-spin{width:22px;height:22px;border:3px solid var(--dsw-alias-border-l1,#e5e7eb);border-top-color:var(--dsw-alias-brand-primary,#4f6ef7);border-radius:99px;animation:skm-sp .8s linear infinite}
@keyframes skm-sp{to{transform:rotate(360deg)}}
.skm-err{color:var(--dsw-alias-state-error-primary,#dc2626);font-size:12px;margin:8px 0;white-space:pre-wrap;word-break:break-all}
.skm-note{font-size:11px;color:var(--dsw-alias-label-tertiary,#9ca3af);margin:8px 4px 0}
.skm-mask{position:fixed;inset:0;background:rgba(15,18,25,.45);display:flex;align-items:center;justify-content:center;z-index:1000}
.skm-panel{width:min(960px,94vw);height:min(820px,92vh);background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:16px;display:flex;flex-direction:column;padding:18px 20px;box-shadow:0 24px 70px rgba(0,0,0,.3)}
.skm-panelhead{display:flex;align-items:flex-start;gap:10px}
.skm-close{border:none;background:none;font:inherit;cursor:pointer;color:var(--dsw-alias-label-secondary,#6b7280);font-size:16px;padding:2px 6px;border-radius:6px}
.skm-close:hover{background:var(--dsw-alias-interactive-bg-hover,#f3f4f6)}
.skm-toast{position:fixed;right:22px;bottom:22px;z-index:2000;background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:12px;padding:13px 16px;box-shadow:0 12px 40px rgba(0,0,0,.18);display:flex;align-items:center;gap:10px;font-size:13px;color:var(--dsw-alias-label-primary,#1f2328);max-width:340px}
.skm-sidebtn{box-sizing:border-box;cursor:pointer;width:calc(100% + 8px);height:34px;color:var(--dsw-alias-label-primary);background:none;border:none;border-radius:12px;flex:none;align-items:center;gap:8px;margin:4px -4px;padding:6px 2px 6px 10px;font-family:inherit;font-size:14px;line-height:22px;display:flex;overflow:hidden}
.skm-sidebtn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.skm-sidebtn.skm-rail{border-radius:50%;justify-content:center;gap:0;width:36px;height:36px;margin:8px 0 10px;padding:0}
.skm-sidebtnLabel{white-space:nowrap;overflow:hidden}
.skm-tabs{display:flex;gap:2px;margin-top:10px;border-bottom:1px solid var(--dsw-alias-border-l1,#e5e7eb);padding-bottom:8px}
.skm-tab{font:inherit;font-size:13px;font-weight:600;border:none;background:none;color:var(--dsw-alias-label-secondary,#6b7280);padding:4px 12px;border-radius:7px;cursor:pointer}
.skm-tab:hover{background:var(--dsw-alias-interactive-bg-hover,#f3f4f6)}
.skm-tab.on{color:var(--dsw-alias-brand-primary,#4f6ef7)}
.skm-installed-head{display:flex;align-items:center;gap:8px;margin-bottom:8px}
.skm-installed-count{font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280)}
.skm-refresh{margin-left:auto;font:inherit;font-size:12px;border:1px solid var(--dsw-alias-border-l1,#e5e7eb);background:var(--dsw-alias-bg-layer-1,#fff);border-radius:7px;padding:4px 12px;cursor:pointer;color:var(--dsw-alias-label-secondary,#6b7280)}
.skm-refresh:hover{color:var(--dsw-alias-label-primary,#1f2328)}
.skm-list{display:flex;flex-direction:column;gap:8px}
.skm-item{background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:10px;padding:10px 14px;display:flex;align-items:center;gap:10px;min-width:0}
.skm-item .skm-nm{font-size:13px}
.skm-item-spec{font-size:11px;color:var(--dsw-alias-label-secondary,#9ca3af);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.skm-badge{font-size:10px;color:var(--dsw-alias-label-secondary,#9ca3af);border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:99px;padding:1px 8px;flex-shrink:0}
.skm-btn.uninstall{background:transparent;color:var(--dsw-alias-state-error-primary,#dc2626);border:1px solid var(--dsw-alias-border-l1,#e5e7eb)}
.skm-btn.uninstall:hover{background:rgba(220,38,38,.08)}
.skm-btn.ghost{background:none;color:var(--dsw-alias-label-secondary,#6b7280);border:1px solid var(--dsw-alias-border-l1,#e5e7eb)}
.skm-btn.ghost:hover{color:var(--dsw-alias-label-primary,#1f2328)}
.skm-note-bar{display:flex;align-items:center;gap:10px;background:var(--dsw-alias-state-success-bg,#f0fdf4);border:1px solid var(--dsw-alias-state-success-border,#bbf7d0);border-radius:9px;padding:8px 12px;margin-bottom:10px;font-size:12px;color:var(--dsw-alias-state-success-primary,#16a34a)}
`

function injectStyles() {
  if (document.querySelector('style[data-plugin-css="seekcode-market"]') !== null) return
  const tag = document.createElement('style')
  tag.dataset.plugin = 'seekcode-market'
  tag.dataset.pluginCss = 'seekcode-market'
  tag.textContent = CSS
  document.head.appendChild(tag)
}

function avatarColor(name) {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0
  return 'hsl(' + (((hash % 360) + 360) % 360) + ' 55% 52%)'
}

function readSession(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') } catch { return null }
}

function isInstalled(plugin, installed) {
  if (installed[plugin.name] !== undefined) return true
  if (plugin.npm && installed[plugin.npm] !== undefined) return true
  const needle = ('github:' + plugin.repo).toLowerCase()
  return Object.values(installed).some((spec) => String(spec).toLowerCase().includes(needle))
}

/**
 * Parse a JSON response defensively. The harness runs the market's host
 * routes from the code it loaded at boot; after an app update the frontend
 * bundle is served fresh from disk while the host routes may still be the
 * old ones (no /uninstall yet, etc.). In that window a POST falls through to
 * the static fallback (405 / HTML / empty body) and browsers — Safari in
 * particular — surface that as an opaque "The string did not match the
 * expected pattern." Instead of letting that leak, show a restart hint.
 */
async function readJson(res) {
  const text = await res.text().catch(() => '')
  try {
    return JSON.parse(text)
  } catch {
    if (res.ok) throw new Error('服务响应格式异常，请刷新页面后重试')
    throw new Error('插件市场服务需要重启才能应用更新，请重启 SeekCode 应用后再试')
  }
}

/** The sidebar entry icon: a storefront. */
function MarketIcon({ size }) {
  return h('svg', { width: size || 16, height: size || 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
    h('path', { d: 'M4 10v9a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-9' }),
    h('path', { d: 'M3 10l1.5-5h15L21 10' }),
    h('path', { d: 'M3 10a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0' }),
    h('path', { d: 'M9 21v-5h6v5' }),
  )
}

/** The installed-plugins pane: searchable list with one-click uninstall. */
function InstalledPane({ t, installed, builtin, query, busyName, note, onUninstall, onRefresh, onDismissNote, onRestart }) {
  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    return Object.entries(installed)
      .filter(([name, spec]) => !q || (name + ' ' + spec).toLowerCase().includes(q))
      .sort((a, b) => a[0].localeCompare(b[0]))
  }, [installed, query])

  const count = Object.keys(installed).length
  return h('div', null,
    h('div', { className: 'skm-installed-head' },
      h('span', { className: 'skm-installed-count' }, t('tabInstalled') + ' (' + count + ')'),
      h('button', { className: 'skm-refresh', onClick: onRefresh }, t('refresh'))),
    note && h('div', { className: 'skm-note-bar' },
      h('span', null, t('uninstalledNote').replace('{name}', note)),
      h('button', { className: 'skm-btn install', onClick: onRestart }, t('restartNow')),
      h('button', { className: 'skm-btn ghost', onClick: onDismissNote }, t('close'))),
    list.length === 0
      ? h('div', { className: 'skm-loading' }, count === 0 ? t('emptyInstalled') : t('empty'))
      : h('div', { className: 'skm-list' },
          list.map(([name, spec]) => {
            const isBuiltin = builtin.includes(name)
            const isBusy = busyName === name
            const uninstallBtn = isBuiltin
              ? null
              : h('button', {
                  className: 'skm-btn uninstall' + (isBusy ? ' busy' : ''),
                  disabled: isBusy,
                  onClick: () => onUninstall(name),
                }, isBusy ? t('uninstalling') : t('uninstall'))
            return h('div', { key: name, className: 'skm-item' },
              h('div', { className: 'skm-av', style: { background: avatarColor(name) } }, name[0]?.toUpperCase() || '?'),
              h('div', { style: { minWidth: 0, flex: 1 } },
                h('div', { className: 'skm-nm' }, name),
                h('div', { className: 'skm-item-spec' }, spec)),
              isBuiltin && h('span', { className: 'skm-badge' }, t('builtinBadge')),
              uninstallBtn)
          })),
  )
}

/** The market body: Discover / Installed tabs, search, filters and lists. */
function MarketBody({ t, lang }) {
  const [state, setState] = useState({ status: 'loading', entries: [], installed: {}, builtin: [], error: null })
  const [view, setView] = useState('discover')
  const [query, setQuery] = useState('')
  const [cat, setCat] = useState('all')
  const [sort, setSort] = useState('hot')
  const [busy, setBusy] = useState(null)
  const [uninstalling, setUninstalling] = useState(null)
  const [uninstalledNote, setUninstalledNote] = useState(null)
  const [error, setError] = useState(null)
  const [restarting, setRestarting] = useState(null)

  const load = useCallback(async (silent) => {
    if (!silent) setState((s) => ({ ...s, status: 'loading' }))
    try {
      const [reg, inst] = await Promise.all([
        fetch('/seekcode-market/registry').then((r) => r.json()),
        fetch('/seekcode-market/installed').then((r) => r.json()),
      ])
      if (!Array.isArray(reg.entries)) throw new Error(reg.error || 'bad registry response')
      setState({
        status: 'ready',
        entries: reg.entries,
        installed: inst.installed || {},
        builtin: Array.isArray(inst.builtin) ? inst.builtin : [],
        error: null,
      })
    } catch (e) {
      setState((s) => ({ ...s, status: 'error', error: String(e && e.message ? e.message : e) }))
    }
  }, [])

  useEffect(() => { load() }, [load])

  const cats = useMemo(() => {
    const map = new Map()
    for (const e of state.entries) {
      if (!map.has(e.cat)) map.set(e.cat, 0)
      map.set(e.cat, map.get(e.cat) + 1)
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1])
  }, [state.entries])

  const list = useMemo(() => {
    let out = state.entries.filter((e) => (cat === 'all' || e.cat === cat))
    const q = query.trim().toLowerCase()
    if (q) {
      out = out.filter((e) =>
        (e.name + ' ' + e.owner + ' ' + e.desc + ' ' + (e.descZh || '')).toLowerCase().includes(q))
    }
    if (sort === 'new') {
      // keep catalog order (repo's build sorts by stars; "new" = insertion order)
    } else {
      out = [...out].sort((a, b) => (b.stars ?? -1) - (a.stars ?? -1))
    }
    return out
  }, [state.entries, cat, query, sort])

  async function doInstall(plugin) {
    setBusy(plugin.url)
    setError(null)
    try {
      const res = await fetch('/seekcode-market/install', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: plugin.url }),
      })
      const data = await readJson(res)
      if (!res.ok || !data.ok) throw new Error(data.error || 'install failed')
      const done = readSession('seekcode-market:installed') || []
      done.push(plugin.name)
      localStorage.setItem('seekcode-market:installed', JSON.stringify(done))
      setState((s) => ({ ...s, installed: { ...s.installed, [plugin.npm || ('github:' + plugin.repo)]: '*' } }))
      setRestarting(plugin.name)
      if (typeof window.seekcode?.restartHarness === 'function') {
        // The native shell takes over from here: it overlays a restart
        // notice, restarts the harness and rebuilds the window. The invoke
        // promise may never settle (the page is about to be replaced), so a
        // rejection must not surface as an unhandled error.
        try {
          const invoked = window.seekcode.restartHarness()
          if (invoked && typeof invoked.catch === 'function') invoked.catch(() => {})
        } catch (e) { /* the shell owns the restart from here */ }
      } else {
        setError(t('restartManually'))
        setRestarting(null)
      }
    } catch (e) {
      setError(String(e && e.message ? e.message : e))
      setBusy(null)
    }
  }

  async function doUninstall(name) {
    setUninstalling(name)
    setError(null)
    try {
      const res = await fetch('/seekcode-market/uninstall', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      const data = await readJson(res)
      if (!res.ok || !data.ok) throw new Error(data.error || 'uninstall failed')
      setUninstalledNote(name)
      // Refresh quietly: the installed list updates immediately (and the
      // Discover tab loses its "installed" badge) without flashing loading.
      await load(true)
    } catch (e) {
      setError(String(e && e.message ? e.message : e))
    } finally {
      setUninstalling(null)
    }
  }

  /** Ask the native shell to restart the harness (uninstall takes effect). */
  function requestRestart() {
    setRestarting(true)
    if (typeof window.seekcode?.restartHarness === 'function') {
      // The native shell takes over from here: it overlays a restart
      // notice, restarts the harness and rebuilds the window. The invoke
      // promise may never settle (the page is about to be replaced), so a
      // rejection must not surface as an unhandled error.
      try {
        const invoked = window.seekcode.restartHarness()
        if (invoked && typeof invoked.catch === 'function') invoked.catch(() => {})
      } catch (e) { /* the shell owns the restart from here */ }
    } else {
      setError(t('restartManually'))
      setRestarting(false)
    }
  }

  if (state.status === 'loading') {
    return h('div', { className: 'skm-loading' }, h('div', { className: 'skm-spin' }), t('loading'))
  }
  if (state.status === 'error') {
    return h('div', { className: 'skm-loading' },
      h('div', { className: 'skm-err' }, t('loadFail') + ': ' + state.error),
      h('button', { className: 'skm-btn install', onClick: load }, t('retry')))
  }

  const catLabel = (id) => (lang === 'zh' ? zhCats[id] || id : enCats[id] || id)
  void catLabel
  return h('div', { className: 'skm-root' },
    h('div', { className: 'skm-head' },
      h('h2', { className: 'skm-title' }, t('nav')),
      h('div', { className: 'skm-sub' }, t('subtitle')),
      h('div', { className: 'skm-tabs' },
        h('button', { className: 'skm-tab' + (view === 'discover' ? ' on' : ''), onClick: () => setView('discover') }, t('tabDiscover')),
        h('button', { className: 'skm-tab' + (view === 'installed' ? ' on' : ''), onClick: () => setView('installed') }, t('tabInstalled') + ' ' + Object.keys(state.installed).length)),
      h('div', { className: 'skm-search' },
        h('input', {
          type: 'search',
          placeholder: view === 'installed' ? t('searchPhInstalled') : t('searchPh'),
          value: query,
          onInput: (e) => setQuery(e.target.value),
        })),
    ),
    h('div', { className: 'skm-body' },
      error && h('div', { className: 'skm-err' }, error),
      restarting && h('div', { className: 'skm-note' }, restarting === true ? t('restarting') : t('restartingHint')),
      view === 'installed'
        ? h(InstalledPane, {
            t,
            installed: state.installed,
            builtin: state.builtin,
            query,
            busyName: uninstalling,
            note: uninstalledNote,
            onUninstall: doUninstall,
            onRefresh: () => load(),
            onDismissNote: () => setUninstalledNote(null),
            onRestart: requestRestart,
          })
        : h('div', null,
            h('div', { className: 'skm-cats' },
              h('button', { className: 'skm-chip' + (cat === 'all' ? ' on' : ''), onClick: () => setCat('all') }, t('all') + ' ' + state.entries.length),
              cats.map(([id, n]) =>
                h('button', { key: id, className: 'skm-chip' + (cat === id ? ' on' : ''), onClick: () => setCat(id) },
                  (lang === 'zh' ? zhCats[id] || id : enCats[id] || id) + ' ' + n)),
              h('div', { className: 'skm-sort' },
                h('button', { className: sort === 'hot' ? 'on' : '', onClick: () => setSort('hot') }, t('sortHot')),
                h('button', { className: sort === 'new' ? 'on' : '', onClick: () => setSort('new') }, t('sortNew'))),
            ),
            list.length === 0
              ? h('div', { className: 'skm-loading' }, t('empty'))
              : h('div', { className: 'skm-grid' },
                list.map((plugin) => {
                  const installed = isInstalled(plugin, state.installed)
                  const isBusy = busy === plugin.url
                  return h('div', { key: plugin.url, className: 'skm-card' },
                    h('div', { className: 'skm-row1' },
                      h('div', { className: 'skm-av', style: { background: avatarColor(plugin.name) } },
                        plugin.name[0]?.toUpperCase() || '?'),
                      h('div', { style: { minWidth: 0, flex: 1 } },
                        h('div', { className: 'skm-nm' }, plugin.name),
                        h('div', { className: 'skm-owner' }, plugin.owner)),
                      h('span', { className: 'skm-star' }, plugin.stars != null ? t('stars') + ' ' + plugin.stars : '')),
                    h('div', { className: 'skm-desc' }, lang === 'zh' && plugin.descZh ? plugin.descZh : plugin.desc),
                    h('div', { className: 'skm-foot' },
                      h('span', { className: 'skm-cat' }, lang === 'zh' ? zhCats[plugin.cat] || plugin.cat : enCats[plugin.cat] || plugin.cat),
                      h('a', { className: 'skm-src', href: plugin.url, target: '_blank', rel: 'noreferrer' }, t('source')),
                      h('span', { className: 'skm-grow' }),
                      installed
                        ? h('button', { className: 'skm-btn done', disabled: true }, t('installedBadge'))
                        : h('button', {
                            className: 'skm-btn install' + (isBusy ? ' busy' : ''),
                            disabled: isBusy,
                            onClick: () => doInstall(plugin),
                          }, isBusy ? t('installing') : t('install'))),
                  )
                })),
            h('div', { className: 'skm-note' }, t('installHint')),
          ),
    ),
  )
}

/** Full-screen market page (opened from the sidebar button). */
function MarketOverlay({ t, lang, onClose }) {
  useEffect(() => {
    injectStyles()
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return h('div', { className: 'skm-mask', onClick: (e) => { if (e.target === e.currentTarget) onClose() } },
    h('div', { className: 'skm-panel', style: { position: 'relative' } },
      h('button', {
        className: 'skm-close',
        onClick: onClose,
        'aria-label': t('close'),
        style: { position: 'absolute', top: 14, right: 14, zIndex: 10 },
      }, '✕'),
      h(MarketBody, { t, lang }),
    ),
  )
}

/** Sidebar footer entry — rendered directly above the Settings button. */
function MarketButton({ wide, t }) {
  const [open, setOpen] = useState(false)
  const [lang] = useState(uiLang)
  useEffect(() => { injectStyles() }, [])
  // The overlay must portal to document.body: it is position:fixed, and the
  // button lives inside the sidebar DOM tree. Any ancestor carrying
  // backdrop-filter / filter / transform (e.g. a frosted-glass sidebar)
  // becomes the containing block for fixed descendants and would trap the
  // full-screen overlay in the sidebar strip.
  return h(React.Fragment, null,
    h('button', {
      className: 'skm-sidebtn' + (wide ? '' : ' skm-rail'),
      title: t('nav'),
      onClick: () => setOpen(true),
    },
      h(MarketIcon, { size: wide ? 16 : 18 }),
      wide && h('span', { className: 'skm-sidebtnLabel' }, t('nav'))),
    open && createPortal(
      h(MarketOverlay, { t, lang, onClose: () => setOpen(false) }),
      document.body),
  )
}

/** Settings-section variant: the market embedded in the settings panel. */
function MarketSection({ t }) {
  const [lang] = useState(uiLang)
  useEffect(() => { injectStyles() }, [])
  return h(MarketBody, { t, lang })
}

/** Post-restart confirmation toast (floating card, auto-dismiss). */
function InstallToast() {
  const [names, setNames] = useState(() => {
    const value = readSession('seekcode-market:installed')
    localStorage.removeItem('seekcode-market:installed')
    return Array.isArray(value) ? value : []
  })
  useEffect(() => {
    if (names.length === 0) return
    injectStyles()
    const timer = setTimeout(() => setNames([]), 12000)
    return () => clearTimeout(timer)
  }, [names])
  if (names.length === 0) return null
  return h('div', { className: 'skm-toast' },
    h('span', null, '✨'),
    h('span', null, names.join(', ') + ' ' + (uiLang() === 'zh' ? '已安装并已生效' : 'installed and live')),
    h('button', { className: 'skm-btn install', onClick: () => setNames([]) }, uiLang() === 'zh' ? '知道了' : 'Got it'))
}

exports.name = 'seekcode-market'
exports.inject = ['slots', 'locale']
exports.apply = function apply(ctx) {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'seekcode-market: dictionaries')
  const t = ctx.locale.bind(NS)

  // Entry: sidebar footer, directly above the Settings button.
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action',
    id: 'seekcode-market',
    locale: NS,
    inject: () => ({ t }),
  }, MarketButton))

  // Entry: a settings section too.
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'seekcode-market',
    order: 30,
    label: () => t('nav'),
    locale: NS,
    inject: () => ({ t }),
  }, MarketSection))

  // Post-restart "installed and live" toast.
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'seekcode-market-toast',
    label: () => 'seekcode-market',
  }, InstallToast))
}

return module.exports; } });
