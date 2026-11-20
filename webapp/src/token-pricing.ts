// DeepSeek published CNY prices, checked 2026-11-21: price per million tokens.
// Rates are estimates, not account billing; pricing and holiday schedules may change.
export type PricedCall = { model: string; startedAt: string; usage: { input: number; output: number; cached: number | null } | null }
type Price = { min: number; max: number; unknown: number }
const prices: Record<string, { cached: number; input: number; output: number }> = {
  'deepseek-flash': { cached: 0.02, input: 1, output: 4 },
  'deepseek-v4-flash': { cached: 0.02, input: 1, output: 4 },
  'deepseek-v4-flash-vision-exp': { cached: 0.02, input: 1, output: 4 },
  'deepseek-v4-pro': { cached: 0.15, input: 4.5, output: 13.5 },
}
const beijing = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export function estimateCall(call: PricedCall): Price {
  const rates = prices[call.model], usage = call.usage
  if (!rates || !usage || !call.startedAt || Number.isNaN(Date.parse(call.startedAt))) return { min: 0, max: 0, unknown: 1 }
  const parts = Object.fromEntries(beijing.formatToParts(new Date(call.startedAt)).map(part => [part.type, part.value]))
  const minutes = Number(parts.hour) * 60 + Number(parts.minute)
  // A weekday in a peak window may still be a Chinese public holiday; keep both possibilities.
  const possiblePeak = !['Sat', 'Sun'].includes(parts.weekday) && ((minutes >= 540 && minutes < 720) || (minutes >= 840 && minutes < 1080))
  const lowInput = usage.cached === null ? usage.input * rates.cached : usage.cached * rates.cached + (usage.input - usage.cached) * rates.input
  const highInput = usage.cached === null ? usage.input * rates.input : lowInput
  return { min: (lowInput + usage.output * rates.output) / 1_000_000,
    max: (highInput + usage.output * rates.output) * (possiblePeak ? 2 : 1) / 1_000_000, unknown: 0 }
}
export function estimateCalls(calls: PricedCall[]): Price {
  return calls.map(estimateCall).reduce((sum, price) => ({ min: sum.min + price.min, max: sum.max + price.max, unknown: sum.unknown + price.unknown }), { min: 0, max: 0, unknown: 0 })
}
export function formatEstimate(calls: PricedCall[]): string {
  if (!calls.length) return '暂无估算'
  const { min, max, unknown } = estimateCalls(calls)
  if (unknown === calls.length) return '费用无法估算'
  const money = (value: number) => `¥${value.toFixed(4)}`
  return `${unknown ? '至少 ' : ''}${money(min)}${max - min > 0.000000001 ? `–${money(max)}` : ''}${unknown ? ` · ${unknown} 次无法估算` : ''}`
}
