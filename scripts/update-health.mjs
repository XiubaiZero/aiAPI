import { config } from './sync-config.mjs'
import { providers } from './catalog-core.mjs'
import { validateCatalog } from './pricing-validation.mjs'

export function evaluateHealth(catalog, now = Date.now()) {
  validateCatalog(catalog)
  const errors = []
  const warnings = catalog.issues.map((issue) => issue.provider + ' · ' + issue.message)
  const { mode, report, rollout, fetchedAt, sourceVersion } = catalog.sync ?? { mode: 'off', report: [] }
  const lines = ['同步模式 ' + mode + ' · ' + catalog.lastRunAt]
  for (const provider of providers) {
    const status = catalog.providerStatus[provider]
    const last = Date.parse(status?.failureSince ?? status?.checkedAt)
    if (!Number.isFinite(last) || now - last >= config.staleHours * 3600_000) {
      errors.push(provider + ' 缺少可靠核验时间或已超过 ' + config.staleHours + ' 小时未完整核验')
    }
  }
  if (mode !== 'off') {
    lines.push('LiteLLM 匹配 ' + report.filter((m) => m.matched).length + '/' + report.length +
      '，价格一致 ' + report.filter((m) => m.priceMatch).length + '/' + report.length)
    if (catalog.sync.conflicts?.length) lines.push('隔离重复 ID ' + catalog.sync.conflicts.join(', '))
    if (sourceVersion) lines.push('获取时间 ' + fetchedAt + ' · SHA256 ' + sourceVersion)
    if (mode === 'observe') lines.push('自动观察进度 ' + (rollout?.days ?? 0) + '/' + config.observations)
    for (const item of report) {
      const detail = [item.reason, ...item.differences].filter(Boolean).join('，')
      if (!detail) continue
      const subject = item.provider + '/' + item.id + (item.official ? ' 本次官方对比 ' : ' 历史对比 ')
      if (!item.priceMatch) warnings.push(subject + detail)
      else lines.push(subject + detail)
    }
  }
  for (const item of catalog.pendingModels) warnings.push(item.provider + '/' + item.id + ' ' + item.reason)
  for (const model of catalog.models) {
    if (model.fallbackReason) lines.push(model.id + ' · ' + model.priceSource + ' · ' + model.fallbackReason)
  }
  return { errors, warnings, lines }
}
