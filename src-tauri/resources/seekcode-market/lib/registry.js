// seekcode-market — catalog loader.
//
// The catalog is the awesome-dsh-plugin GitHub repository (the source of
// truth the community site is built from). We fetch its READMEs (EN + ZH)
// plus the data/*.json ledgers and merge them the same way the repo's own
// build-site.mjs does:
//   - `- [name](github url) - description` rows under a category heading;
//   - data/npm-map.json: repo URL -> npm package name (null when unpublished);
//   - data/stars.json: repo URL -> GitHub star count.
//
// The data/*.json ledgers are optional enrichment: a ledger that is missing
// or fails to load degrades to empty instead of failing the whole catalog.
//
// Fetches are cached in memory for an hour; a failed refresh keeps serving
// the previous snapshot so a flaky network never blanks the market.

import { homedir } from 'node:os'
import { join } from 'node:path'

const BASE = 'https://raw.githubusercontent.com/awesome-dsh-plugin/awesome-dsh-plugin/main'
const TTL_MS = 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 10_000

/** Category ids in catalog order (mirrors the repo's site/locales.mjs). */
const CAT_IDS = ['ui', 'theme', 'session', 'memory', 'tools', 'skill', 'workflow', 'notify', 'model', 'dev', 'fun']

/** Substrings that identify a category heading in each README locale. */
const CAT_MARKERS = {
  en: {
    ui: 'UI Enhancements', theme: 'Themes & Appearance', session: 'Sessions & Messages',
    memory: 'Memory', tools: 'Tools & Capabilities', skill: 'Skills',
    workflow: 'Workflow & Automation', notify: 'Notifications & Integrations',
    model: 'Models & Providers', dev: 'Development & Runtime', fun: 'Just for Fun',
  },
  zh: {
    ui: 'UI 增强', theme: '主题与外观', session: '会话与消息', memory: '记忆',
    tools: '工具与能力', skill: '技能包', workflow: '工作流与自动化',
    notify: '通知与集成', model: '模型与账号接入', dev: '开发与运行时', fun: '娱乐',
  },
}

const CAT_LABELS = {
  en: { ui: 'UI Enhancements', theme: 'Themes & Appearance', session: 'Sessions & Messages', memory: 'Memory', tools: 'Tools & Capabilities', skill: 'Skills', workflow: 'Workflow & Automation', notify: 'Notifications & Integrations', model: 'Models & Providers', dev: 'Development & Runtime', fun: 'Just for Fun' },
  zh: { ui: 'UI 增强', theme: '主题与外观', session: '会话与消息', memory: '记忆', tools: '工具与能力', skill: '技能包', workflow: '工作流与自动化', notify: '通知与集成', model: '模型与账号接入', dev: '开发与运行时', fun: '娱乐' },
}

/** One catalog entry, merged across locales and ledgers. */
// { name, url, owner, repo, cat, desc, descZh, npm, stars }

let cache = null // { at, data }

async function fetchText(path) {
  const res = await fetch(`${BASE}/${path}`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`)
  return res.text()
}

/** Parse `- [name](https://github.com/owner/repo) - description` rows with their category heading. */
function parseReadme(text, locale) {
  const markers = CAT_MARKERS[locale]
  const out = new Map() // url -> { name, url, cat, desc }
  let cat = null
  for (const line of text.split('\n')) {
    const heading = line.match(/^#{2,3} (.+)$/)
    if (heading) {
      cat = CAT_IDS.find((id) => heading[1].includes(markers[id])) ?? null
      continue
    }
    const m = line.match(/^- \[(.+?)\]\((https:\/\/github\.com\/[^)]+)\) [—-] (.+)$/)
    if (m && cat) out.set(m[2], { name: m[1], url: m[2], cat, desc: m[3] })
  }
  return out
}

/** Optional JSON ledger: a missing or broken ledger degrades to null instead
 *  of failing the load — READMEs are the primary catalog source. */
async function fetchJSON(path) {
  try {
    return JSON.parse(await fetchText(path))
  } catch {
    return null
  }
}

async function loadMerged() {
  if (cache && Date.now() - cache.at < TTL_MS) return { entries: cache.data, source: 'cache' }

  // READMEs are the primary source; the data/*.json ledgers are optional
  // enrichment (npm package names, star counts). A ledger that is missing
  // or failing must not blank the whole market.
  const [enText, zhText, npmMap, stars] = await Promise.all([
    fetchText('README.md').catch(() => null),
    fetchText('README.zh.md').catch(() => null),
    fetchJSON('data/npm-map.json'),
    fetchJSON('data/stars.json'),
  ])
  if (enText === null && zhText === null) throw new Error('catalog READMEs are unreachable')

  const en = enText === null ? new Map() : parseReadme(enText, 'en')
  const zh = zhText === null ? new Map() : parseReadme(zhText, 'zh')
  // zh-only fallback when the default-locale README cannot be fetched.
  const primary = en.size > 0 ? en : zh
  const secondary = primary === en ? zh : en

  const entries = []
  for (const [url, e] of primary) {
    const other = secondary.get(url)
    const owner = url.split('/')[3]
    entries.push({
      name: e.name,
      url,
      owner,
      repo: `${owner}/${url.split('/')[4]}`,
      cat: e.cat,
      desc: e.desc,
      descZh: other?.desc ?? null,
      npm: npmMap?.[url]?.npm ?? null,
      stars: stars?.[url]?.stars ?? null,
    })
  }
  entries.sort((a, b) => (b.stars ?? -1) - (a.stars ?? -1))
  cache = { at: Date.now(), data: entries }
  return { entries, source: 'live' }
}

/** Load the catalog, falling back to the last good snapshot on network failure. */
export async function loadRegistry() {
  try {
    return await loadMerged()
  } catch (error) {
    if (cache) return { entries: cache.data, source: 'cache' }
    throw new Error(`failed to load the plugin catalog: ${error.message}`)
  }
}

/** Profile directory for a profile name ($DSH_HOME/profiles/<name>). */
export function profileDir(profile) {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'profiles', profile)
}

export { CAT_LABELS, CAT_IDS }
