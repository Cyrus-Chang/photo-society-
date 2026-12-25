// 运行方式：node src/features/office/run-tests.mjs
// 用项目自带的 vite 以 SSR 方式加载 TS 测试模块（不装 vitest）。
import { createServer } from 'vite'

const server = await createServer({
  root: process.cwd(),
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false },
  appType: 'custom'
})

let failures = 0
let total = 0
try {
  for (const path of ['/src/features/schedule/schedule.test.mts', '/src/features/office/office.test.mts']) {
    const mod = await server.ssrLoadModule(path)
    const results = await mod.runTests()
    for (const { name, error } of results) {
      total += 1
      if (error) {
        failures += 1
        console.error(`✗ ${name}`)
        console.error(error)
      } else {
        console.log(`✓ ${name}`)
      }
    }
  }
  console.log(`\n${total - failures}/${total} passed`)
} catch (error) {
  failures += 1
  console.error(error)
} finally {
  await server.close()
}
process.exit(failures ? 1 : 0)
