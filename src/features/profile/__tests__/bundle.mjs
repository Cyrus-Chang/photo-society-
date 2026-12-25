/** 用项目里已有的 esbuild 现场打包 TS 模块，不新增依赖。 */
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const root = fileURLToPath(new URL('../../../../', import.meta.url))

export async function loadModule(entrySource, { env = {} } = {}) {
  const { default: esbuild } = await import(pathToFileURL(resolve(root, 'node_modules/esbuild/lib/main.js')).href)
  const define = Object.fromEntries(
    Object.entries({ VITE_AUTH_MODE: "''", VITE_API_BASE_URL: "''", ...env })
      .map(([key, value]) => [`import.meta.env.${key}`, value])
  )
  // Vite 专有的 import.meta.glob：Node 里没有资源目录，统一当成空表
  define['import.meta.glob'] = '__viteGlobStub'
  define['import.meta.globEager'] = '__viteGlobStub'
  const built = await esbuild.build({
    stdin: { contents: `${entrySource}\nexport const __bundleNonce = ${JSON.stringify(Math.random().toString(36))}`, resolveDir: root, loader: 'ts' },
    bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', write: false,
    banner: { js: 'const __viteGlobStub = () => ({});' },
    define, loader: { '.ts': 'ts' }
  })
  const url = `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`
  return import(url)
}

/** 浏览器环境替身：localStorage / window / crypto。 */
export function installBrowserStubs() {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)) },
    removeItem: (key) => { store.delete(key) },
    clear: () => store.clear()
  }
  globalThis.window = {
    addEventListener: () => {}, removeEventListener: () => {},
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    localStorage: globalThis.localStorage
  }
  return store
}

/** fetch 替身：按 方法 + 路径 查表，记录每次请求。 */
export function installFetchStub(routes) {
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase()
    const path = String(url).replace(/^.*?\/api\/v1/, '')
    const call = { method, path, body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers || {} }
    calls.push(call)
    const handler = routes[`${method} ${path}`] ?? routes[`${method} ${path.split('?')[0]}`] ?? routes[`* ${path.split('?')[0]}`]
    if (!handler) return respond(404, { detail: { code: 'RESOURCE_NOT_FOUND', message: '未找到该内容。' } })
    const result = typeof handler === 'function' ? await handler(call) : handler
    if (result instanceof Response) return result
    if (result && result.__response) return result.__response
    return respond(result?.status ?? 200, result?.body ?? result ?? {}, result?.headers)
  }
  return calls
}

export function respond(status, body, headers = {}) {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', ...headers }
  })
}

export const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
