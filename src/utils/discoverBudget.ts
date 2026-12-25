import type { LocationQuery, LocationQueryRaw } from 'vue-router'
import type { BudgetFilter, PublishedQuote, QuoteStatus, WorkCard } from '../types'

const amountPattern = /^[0-9]{1,9}(?:\.[0-9]{1,2})?$/
const priceFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const budgetKeys = ['budget', 'budgetMin', 'budgetMax', 'currency', 'billingUnit'] as const

export function amountMinor(value: string) {
  const [yuan, cents = ''] = value.split('.')
  return Number(yuan) * 100 + Number(cents.padEnd(2, '0'))
}

export function validateBudget(min: unknown, max: unknown, currency: unknown, billingUnit: unknown): {
  filter?: BudgetFilter
  error?: string
} {
  if (min !== undefined && (typeof min !== 'string' || !amountPattern.test(min))) {
    return { error: '最低预算须为非负金额，最多两位小数。' }
  }
  if (max !== undefined && (typeof max !== 'string' || !amountPattern.test(max))) {
    return { error: '最高预算须为非负金额，最多两位小数。' }
  }
  if (min === undefined && max === undefined) return { error: '请填写至少一个预算边界。' }
  if (currency !== 'CNY' || (billingUnit !== 'session' && billingUnit !== 'hour')) {
    return { error: '请确认币种为人民币，并选择按次或按小时。' }
  }
  if (min !== undefined && max !== undefined && amountMinor(min) > amountMinor(max)) {
    return { error: '预算上限必须大于或等于下限。' }
  }
  return { filter: {
    budgetMin: min === undefined ? undefined : String(amountMinor(min) / 100),
    budgetMax: max === undefined ? undefined : String(amountMinor(max) / 100),
    currency, billingUnit
  } }
}

export function readDiscoverBudget(query: LocationQuery): { filter?: BudgetFilter; error?: string; preference?: string } {
  if ('currency' in query || 'billingUnit' in query) {
    return validateBudget(query.budgetMin, query.budgetMax, query.currency, query.billingUnit)
  }
  const min = typeof query.budgetMin === 'string' && amountPattern.test(query.budgetMin) ? query.budgetMin : ''
  const max = typeof query.budgetMax === 'string' && amountPattern.test(query.budgetMax) ? query.budgetMax : ''
  if (min || max) return { preference: budgetLabel(min || undefined, max || undefined) }
  const legacy = typeof query.budget === 'string' ? query.budget.trim() : ''
  return /^\d{1,9}(?:\s*[-–—]\s*\d{1,9})?$/.test(legacy) ? { preference: `¥${legacy}` } : {}
}

export function withoutBudget(query: LocationQuery): LocationQueryRaw {
  const next = { ...query }
  for (const key of budgetKeys) delete next[key]
  return next
}

export function budgetLabel(min?: string, max?: string) {
  if (min !== undefined && max !== undefined) return min === max ? `¥${min}` : `¥${min}–${max}`
  return max !== undefined ? `≤ ¥${max}` : `≥ ¥${min}`
}

export function isPublishedQuote(value: unknown): value is PublishedQuote {
  if (!value || typeof value !== 'object') return false
  const quote = value as PublishedQuote
  return typeof quote.quoteId === 'string' && !!quote.quoteId && quote.currency === 'CNY'
    && (quote.source === 'photographer_service_quote' || quote.source === 'photographer_reference_price')
    && (quote.billingUnit === 'session' || quote.billingUnit === 'hour')
    && Number.isSafeInteger(quote.amountMinMinor) && Number.isSafeInteger(quote.amountMaxMinor)
    && quote.amountMinMinor >= 0 && quote.amountMaxMinor >= quote.amountMinMinor
}

export function quoteFitsBudget(quote: unknown, budget: BudgetFilter) {
  return isPublishedQuote(quote) && quote.currency === budget.currency && quote.billingUnit === budget.billingUnit
    && (budget.budgetMin === undefined || quote.amountMinMinor >= amountMinor(budget.budgetMin))
    && (budget.budgetMax === undefined || quote.amountMaxMinor <= amountMinor(budget.budgetMax))
}

export function quoteLabel({ quote, quoteStatus }: Pick<WorkCard, 'quote' | 'quoteStatus'>) {
  if (quote) {
    const low = priceFormat.format(quote.amountMinMinor / 100)
    const high = priceFormat.format(quote.amountMaxMinor / 100)
    const source = quote.source === 'photographer_service_quote' ? '服务报价' : '摄影师参考价'
    return `${source} ¥${low === high ? low : `${low}–${high}`}／${quote.billingUnit === 'hour' ? '小时' : '次'}`
  }
  const labels: Partial<Record<QuoteStatus, string>> = { starting_at: '仅有起价', negotiable: '面议' }
  return quoteStatus ? labels[quoteStatus] ?? '报价未知' : '报价未知'
}

export function discoverReturnPath(value: unknown) {
  return typeof value === 'string' && (value === '/discover' || value.startsWith('/discover?'))
    ? value : '/discover'
}
