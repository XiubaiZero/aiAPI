import { matchModel } from './model-matcher.mjs'
import { checkBackup, limits, positive, prices } from './pricing-validation.mjs'

// Strip transient values BEFORE lifecycle decisions, including archiving.
export function restoreOfficial(model) {
  const { lastOfficialPrice, fieldSources, priceSource, fallbackAt, fallbackReason,
    sourceVersion, syncStatus, ...official } = model
  return { ...official, ...lastOfficialPrice }
}

export function resolvePrices(model, entry, { mode, source, checkedAt, report }) {
  const backup = matchModel(source, model)
  const partial = entry?.partial ?? {}
  const reference = entry?.record ?? model
  const invalid = checkBackup(backup, model, partial, checkedAt.slice(0, 10))
  const differences = backup ? [...prices, ...limits].filter((f) => reference[f] !== backup[f])
    .map((f) => f + ' ' + reference[f] + ' → ' + (backup[f] ?? '—')) : []
  const priceMatch = !!backup && !invalid && prices.every((f) => backup[f] === reference[f])
  if (mode !== 'off') report.push({ provider: model.provider, id: model.id, matched: !!backup,
    priceMatch, differences, reason: invalid, official: !!entry?.record })
  if (entry?.record) return { ...model, priceSource: 'official', syncStatus: 'verified' }

  const allow = mode === 'fallback' && !invalid
  const result = { ...model, fieldSources: {}, lastOfficialPrice: {},
    fallbackReason: entry?.error ?? '官方目录未核验到该模型', syncStatus: 'review' }
  for (const field of prices) {
    // Keep the last complete snapshot tied to checkedAt for rollback and archival.
    const current = positive(partial[field])
    const origin = current ? 'official' : allow ? 'litellm' : 'history'
    result.fieldSources[field] = origin
    result[field] = current ? partial[field] : allow ? backup[field] : model[field]
    result.lastOfficialPrice[field] = model[field]
  }
  const origins = Object.values(result.fieldSources)
  result.priceSource = origins.includes('litellm') ? 'litellm' : origins.includes('history') ? 'history' : 'official'
  if (result.priceSource === 'litellm') {
    result.syncStatus = 'fallback'
    result.fallbackAt = source.fetchedAt
    result.sourceVersion = source.version
  } else if (result.priceSource === 'history') {
    result.syncStatus = 'history'
    if (mode === 'fallback') result.fallbackReason += '，' + invalid
  }
  return result
}
