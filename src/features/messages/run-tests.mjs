// 运行方式：node src/features/messages/run-tests.mjs
// 用项目自带的 vite 以 SSR 方式加载 TS 模块（不改依赖、不装 vitest）。
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const shim = fileURLToPath(new URL('./test-shim.ts', import.meta.url)).replace(/\\/g, '/')

const server = await createServer({
  root: process.cwd(),
  logLevel: 'error',
  // 只加载测试用到的 TS 模块：不做依赖预扫描，避免被其他窗口尚未交付的页面拖累
  optimizeDeps: { noDiscovery: true, include: [] },
  resolve: { alias: [{ find: /^.*services\/api$/, replacement: shim }] },
  server: { middlewareMode: true, hmr: false },
  appType: 'custom'
})

let failures = 0
try {
  const mod = await server.ssrLoadModule('/src/features/messages/messages.test.mts')
  const results = await mod.runTests()
  for (const { name, error } of results) {
    if (error) {
      failures += 1
      console.error(`✗ ${name}`)
      console.error(error)
    } else {
      console.log(`✓ ${name}`)
    }
  }
  console.log(`\n${results.length - failures}/${results.length} passed`)
} catch (error) {
  failures += 1
  console.error(error)
} finally {
  await server.close()
}
process.exit(failures ? 1 : 0)
