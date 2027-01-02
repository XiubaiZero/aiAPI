import { config } from './sync-config.mjs'
import { providers, familyKey, compareVersion } from './catalog-core.mjs'

export const prices = ['inputPricePerMillionUsd', 'outputPricePerMillionUsd']
export const limits = ['inputContextTokens', 'outputContextTokens']
export const positive = (value) => Number.isFinite(value) && value > 0

export function validateCatalog(catalog) {
  const ids = new Set()
  if (!Array.isArray(catalog.models) || !Array.isArray(catalog.archivedModels) ||
      !providers.every((provider) => catalog.models.some((m) => m.provider === provider))) {
    throw new Error('目录为空或缺失厂商，停止发布')
  }
  for (const model of [...catalog.models, ...catalog.archivedModels]) {
    const key = model.provider + ':' + model.id
    if (!providers.includes(model.provider) || !model.id || ids.has(key) ||
        !Number.isFinite(Date.parse(model.checkedAt)) ||
        !prices.every((field) => positive(model[field])) ||
        !limits.every((field) => Number.isSafeInteger(model[field]) && model[field] > 0) ||
        (model.priceSource === 'litellm' && (!model.sourceVersion || !Number.isFinite(Date.parse(model.fallbackAt)) ||
          !model.lastOfficialPrice || model.archivedAt)) ||
        (model.lastOfficialPrice && !prices.every((field) => positive(model.lastOfficialPrice[field])))) {
      throw new Error('重复或损坏的记录，停止发布 ' + key)
    }
    ids.add(key)
  }
}

// Preserve the last reliable denominator across consecutive partial scans.
export function inspectScan(models, entries, previousCount) {
  if (!entries?.length) throw new Error('官方目录为空')
  const seen = new Set(entries.map((entry) => entry.id))
  if (seen.size !== entries.length) throw new Error('官方目录存在重复 ID')
  const absent = models.filter((m) => !seen.has(m.id))
  const missing = absent.filter((m) => m.provider === 'Gemini' || !entries.some(({ record }) =>
    record && familyKey(m) === familyKey(record) && compareVersion(record, m) > 0)).map((m) => m.id)
  const count = previousCount ?? models.length
  const drop = seen.size < count * (1 - config.maxCatalogDrop)
  const incomplete = entries.some((item) => !item.record)
  const freeze = drop || incomplete || missing.length > models.length * config.maxCatalogDrop
  return { missing, freeze, reliableCount: freeze ? count : seen.size }
}

export function checkBackup(backup, baseline, partial, day) {
  if (!backup) return '无唯一匹配'
  if (backup.deprecationDate && backup.deprecationDate <= day) return '备用记录已标记过期'
  for (const field of prices) {
    const price = backup[field]
    if (!positive(price)) return '备用价格不完整'
    if (positive(partial[field]) && partial[field] !== price) return '备用计价与已核验字段冲突'
    if (Math.abs(price / baseline[field] - 1) > config.maxPriceChange + Number.EPSILON) {
      return '备用价格变动超过 ' + config.maxPriceChange * 100 + '%'
    }
  }
}
