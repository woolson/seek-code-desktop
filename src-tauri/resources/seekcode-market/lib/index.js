// seekcode-market — host entry.
//
// Mounts four same-origin HTTP routes the market UI talks to:
//   GET  /seekcode-market/registry   catalog (fetched from the
//                                    awesome-dsh-plugin GitHub repo, cached)
//   GET  /seekcode-market/installed  plugins already in the web profile
//   POST /seekcode-market/install    one-click install (dsh plugin add)
//   POST /seekcode-market/uninstall  one-click uninstall (dsh plugin remove)
//
// Install/uninstall execute `dsh plugin --profile web add|remove <spec>` as
// a child process through the very node binary that runs this harness (same
// pattern as the `dsh` CLI's own plugin forwarder). Persisted plugin state
// lives in the profile's package.json; the shell (SeekCode) restarts the
// harness so the new bundle layer is composed and the UI reloads with the
// plugin live (or gone).

import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { loadRegistry, profileDir } from './registry.js'

export const name = 'seekcode-market'

const PROFILE = 'web'
const INSTALL_TIMEOUT_MS = 5 * 60 * 1000
const SPEC_RE = /^[A-Za-z0-9@:./_#+-]+$/

/** Plugins SeekCode itself injects into the profile: never user-uninstallable. */
const BUILTIN_PLUGINS = new Set(['seekcode-market', 'seekcode-sidebar-glass'])

function sendJson(response, status, payload) {
  response.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  response.end(JSON.stringify(payload))
}

function sameOrigin(request) {
  const origin = request.headers.origin
  const host = request.headers.host
  if (origin === undefined || host === undefined) return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

async function readJsonBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > 4096) throw new Error('request body too large')
    chunks.push(buffer)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/** Community dependencies of the profile (official in-box scope filtered out). */
function readInstalled() {
  try {
    const manifest = JSON.parse(readFileSync(join(profileDir(PROFILE), 'package.json'), 'utf8'))
    const installed = {}
    for (const [name, spec] of Object.entries(manifest.dependencies ?? {})) {
      if (!name.startsWith('@deepseek-ai/')) installed[name] = spec
    }
    return installed
  } catch {
    return {}
  }
}

/** Whether a package is injected by SeekCode itself and must not be uninstalled. */
function isBuiltinPlugin(name) {
  return BUILTIN_PLUGINS.has(name)
}

/** Install spec for a catalog entry: npm name when published, else github:owner/repo. */
function installSpecOf(entry) {
  if (entry.npm) return entry.npm
  return `github:${entry.repo}`
}

/**
 * Best-effort preflight: read the target package's `dsh` declaration so we
 * can warn before installing something that would not activate.
 * - npm name → registry.npmjs.org/<name>/latest
 * - github:owner/repo → raw.githubusercontent.com (main, then master)
 * Returns null when the manifest cannot be fetched (install proceeds anyway).
 */
async function preflightSpec(spec) {
  let manifest = null
  try {
    if (spec.startsWith('github:')) {
      const repo = spec.slice('github:'.length)
      for (const branch of ['main', 'master']) {
        const res = await fetch(`https://raw.githubusercontent.com/${repo}/${branch}/package.json`, {
          signal: AbortSignal.timeout(6000),
        })
        if (res.ok) { manifest = await res.json(); break }
      }
    } else {
      const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(spec)}/latest`, {
        signal: AbortSignal.timeout(6000),
      })
      if (res.ok) manifest = await res.json()
    }
  } catch {
    return null // network hiccup — do not block the install
  }
  if (manifest === null) return null
  const dsh = manifest.dsh
  if (typeof dsh !== 'object' || dsh === null) {
    return { kind: 'plain', message: '该包没有 dsh 插件声明（dsh.bundle / dsh.client），安装后不会在 Harness 中生效。' }
  }
  if (dsh.bundle === undefined && dsh.client !== undefined) {
    return { kind: 'client-only', message: '该插件是纯前端插件（仅 dsh.client，无服务端 bundle），当前版本暂不支持一键安装。请在命令行使用：dsh plugin --profile web add ' + spec }
  }
  return null
}

/**
 * Run `dsh plugin --profile web <args...>` as a child process through the
 * very node binary that runs this harness (same pattern as the `dsh` CLI's
 * own plugin forwarder). `args` are pnpm arguments forwarded verbatim, e.g.
 * `['add', spec]` or `['remove', name]`.
 */
function runPluginCmd(args) {
  return new Promise((resolvePromise) => {
    // Re-invoke the dsh CLI that launched this host (same node, same entry).
    const entry = process.argv[1]
    const child = spawn(process.execPath, [resolve(entry), 'plugin', '--profile', PROFILE, ...args], {
      // pnpm can block forever on a silent prompt without a TTY; CI mode
      // forces it to act or fail instead of asking.
      env: { ...process.env, CI: 'true' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, INSTALL_TIMEOUT_MS)
    child.stdout.on('data', (chunk) => {
      stdout = (stdout + chunk.toString()).slice(-128 * 1024)
    })
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-64 * 1024)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolvePromise({ exitCode: 127, timedOut: false, stdout, stderr: `${stderr}\n${error.message}` })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolvePromise({ exitCode: code, timedOut, stdout, stderr })
    })
  })
}

export function apply(ctx, config) {
  ctx.inject(['webServer'], (hostCtx) => {
    const host = hostCtx
    host.effect(() => {
      const disposers = [
        host.webServer.register({
          kind: 'exact',
          path: '/seekcode-market/registry',
          handler: async (request, response) => {
            if (request.method !== 'GET') {
              response.writeHead(405, { allow: 'GET' })
              response.end()
              return
            }
            try {
              const { entries, source } = await loadRegistry()
              sendJson(response, 200, { source, entries })
            } catch (error) {
              sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) })
            }
          },
        }),
        host.webServer.register({
          kind: 'exact',
          path: '/seekcode-market/installed',
          handler: (request, response) => {
            if (request.method !== 'GET') {
              response.writeHead(405, { allow: 'GET' })
              response.end()
              return
            }
            const installed = readInstalled()
            sendJson(response, 200, {
              profile: PROFILE,
              installed,
              builtin: Object.keys(installed).filter(isBuiltinPlugin),
            })
          },
        }),
        host.webServer.register({
          kind: 'exact',
          path: '/seekcode-market/install',
          handler: async (request, response) => {
            if (request.method !== 'POST') {
              response.writeHead(405, { allow: 'POST' })
              response.end()
              return
            }
            if (!sameOrigin(request)) {
              sendJson(response, 403, { error: 'cross-origin install rejected' })
              return
            }
            let body
            try {
              body = await readJsonBody(request)
            } catch (error) {
              sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
              return
            }
            const url = typeof body?.url === 'string' ? body.url : ''
            try {
              const { entries } = await loadRegistry()
              const entry = entries.find((e) => e.url === url)
              if (!entry) {
                sendJson(response, 404, { error: 'plugin not found in the catalog' })
                return
              }
              const spec = installSpecOf(entry)
              if (!SPEC_RE.test(spec)) {
                sendJson(response, 400, { error: `unsafe install spec rejected: ${JSON.stringify(spec)}` })
                return
              }
              const preflight = await preflightSpec(spec)
              if (preflight !== null) {
                sendJson(response, 409, { ok: false, name: entry.name, spec, error: preflight.message })
                return
              }
              const result = await runPluginCmd(['add', spec])
              if (result.exitCode === 0 && !result.timedOut) {
                sendJson(response, 200, { ok: true, name: entry.name, spec, output: result.stdout.slice(-4000) })
              } else {
                sendJson(response, 502, {
                  ok: false,
                  name: entry.name,
                  spec,
                  timedOut: result.timedOut,
                  error: result.stderr.slice(-4000) || result.stdout.slice(-4000),
                })
              }
            } catch (error) {
              sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) })
            }
          },
        }),
        host.webServer.register({
          kind: 'exact',
          path: '/seekcode-market/uninstall',
          handler: async (request, response) => {
            if (request.method !== 'POST') {
              response.writeHead(405, { allow: 'POST' })
              response.end()
              return
            }
            if (!sameOrigin(request)) {
              sendJson(response, 403, { error: 'cross-origin uninstall rejected' })
              return
            }
            let body
            try {
              body = await readJsonBody(request)
            } catch (error) {
              sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
              return
            }
            const name = typeof body?.name === 'string' ? body.name : ''
            if (!SPEC_RE.test(name)) {
              sendJson(response, 400, { error: `unsafe package name rejected: ${JSON.stringify(name)}` })
              return
            }
            if (name.startsWith('@deepseek-ai/')) {
              sendJson(response, 400, { error: '内置插件（@deepseek-ai/*）不能通过插件市场卸载。' })
              return
            }
            const installed = readInstalled()
            if (!(name in installed)) {
              sendJson(response, 404, { error: `plugin is not installed: ${name}` })
              return
            }
            if (isBuiltinPlugin(name)) {
              sendJson(response, 400, { error: `${name} 是 SeekCode 内置插件，不能卸载。` })
              return
            }
            try {
              const result = await runPluginCmd(['remove', name])
              if (result.exitCode === 0 && !result.timedOut) {
                sendJson(response, 200, { ok: true, name, output: result.stdout.slice(-4000) })
              } else {
                sendJson(response, 502, {
                  ok: false,
                  name,
                  timedOut: result.timedOut,
                  error: result.stderr.slice(-4000) || result.stdout.slice(-4000),
                })
              }
            } catch (error) {
              sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) })
            }
          },
        }),
      ]
      return () => {
        for (const dispose of disposers) dispose()
      }
    }, 'seekcode-market: http routes')
  })
}
