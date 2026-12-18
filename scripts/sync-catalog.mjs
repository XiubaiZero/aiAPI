import { providers, reconcileProvider } from './catalog-core.mjs'
import { discoverCandidates } from './model-matcher.mjs'
import { restoreOfficial, resolvePrices } from './pricing-fallback.mjs'
import { inspectScan, validateCatalog } from './pricing-validation.mjs'
import { nextRollout, selectMode } from './sync-config.mjs'

export function syncCatalog(previous, { checkedAt, scans, source, sourceError, requested, scheduled, rateError }) {
  validateCatalog(previous)
  const mode = selectMode(requested, previous.sync?.rollout)
  const report = []
  const issues = []
  const providerStatus = { ...previous.providerStatus }
  let catalog = { ...previous, models: previous.models.map(restoreOfficial),
    pendingModels: previous.pendingModels.filter((m) => m.source !== 'litellm') }
  let verified = 0
  for (const provider of providers) {
    const prior = providerStatus[provider] ?? {}
    const models = catalog.models.filter((model) => model.provider === provider)
    const scan = scans[provider] ?? { error: '官方请求未完成' }
    let entries = []
    let reliableCount = prior.reliableCount
    let reason
    let inspection
    try {
      if (scan.error) throw new Error(scan.error)
      inspection = inspectScan(models, scan.entries, reliableCount)
      reliableCount = inspection.reliableCount
      entries = scan.entries
      if (inspection.freeze || inspection.missing.length) {
        const messages = []
        if (inspection.freeze) messages.push('目录或字段不完整，暂停自动归档')
        if (inspection.missing.length) messages.push('目录缺少 ' + inspection.missing.join('、'))
        reason = messages.join('，')
      }
      if (inspection.missing.length) reliableCount = prior.reliableCount ?? models.length
    } catch (error) {
      entries = []
      reason = error.message
    }
    if (inspection) {
      const changes = reconcileProvider(catalog, provider, entries, checkedAt, inspection)
      catalog = { ...catalog, ...changes }
      verified += entries.filter((item) => item.record).length
    }
    if (reason) issues.push({ provider, message: reason })
    const byId = new Map(entries.map((entry) => [entry.id, entry]))
    catalog.models = catalog.models.map((model) => model.provider !== provider ? model :
      resolvePrices(model, byId.get(model.id), { mode, source, checkedAt, report }))
    // New, unpriced candidates warn but must not age otherwise verified active rows.
    const failed = !inspection || catalog.models.some((m) => m.provider === provider && m.syncStatus !== 'verified')
    providerStatus[provider] = { checkedAt: failed ? prior.checkedAt ?? null : checkedAt,
      lastAttemptAt: checkedAt, reliableCount,
      ...failed && { failureSince: prior.failureSince ?? prior.checkedAt ?? checkedAt } }
  }
  if (rateError) issues.push({ provider: 'PBC', message: rateError })
  if (sourceError) issues.push({ provider: 'LiteLLM', message: sourceError })

  if (mode !== 'off') {
    if (source) catalog.pendingModels.push(...discoverCandidates(source, catalog))
    else catalog.pendingModels.push(...previous.pendingModels.filter((m) => m.source === 'litellm' &&
      ![...catalog.models, ...catalog.archivedModels, ...catalog.pendingModels].some((row) =>
        row.provider === m.provider && row.id === m.id)))
  }
  const clean = !!source && !issues.length && report.length === catalog.models.length &&
    report.every((item) => item.priceMatch && item.official) &&
    !catalog.pendingModels.some((item) => item.source !== 'litellm')
  const rollout = nextRollout(previous.sync?.rollout, { requested, scheduled, clean, day: checkedAt.slice(0, 10) })
  const sync = { mode, rollout, verified, conflicts: source?.conflicts, sourceVersion: source?.version, fetchedAt: source?.fetchedAt, report }
  const result = { ...catalog, updatedAt: verified ? checkedAt : previous.updatedAt,
    lastRunAt: checkedAt, providerStatus, issues, sync }
  validateCatalog(result)
  return result
}
