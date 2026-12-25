import { reactive } from 'vue'

/**
 * 私信草稿只放内存：办公页 query 变化会让组件重挂载（App.vue 以 fullPath 作 key），
 * 所以按「账号 → 会话」存到模块级；切账号即丢弃其他账号的草稿，不写任何浏览器存储。
 */
const byAccount = reactive<Record<string, Record<string, string>>>({})

export function officeDrafts(accountId: string | null | undefined): Record<string, string> {
  const key = accountId || ''
  for (const other of Object.keys(byAccount)) if (other !== key) delete byAccount[other]
  if (!byAccount[key]) byAccount[key] = {}
  return byAccount[key]
}
