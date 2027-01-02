import { describe, expect, it } from 'vitest'
import { parseLiteLLM } from './sources/litellm.mjs'
import { matchModel } from './model-matcher.mjs'
import { syncCatalog } from './sync-catalog.mjs'
import { evaluateHealth } from './update-health.mjs'
import { discoverOpenAI, providers } from './catalog-core.mjs'
import { calculateCosts } from '../src/lib/calculator.ts'

const checkedAt = '2026-12-18T10:00:00+08:00'
const before = '2026-12-17T10:00:00+08:00'
const now = Date.parse(checkedAt)
const channels = { OpenAI: 'openai', Anthropic: 'anthropic', Gemini: 'gemini' }
const ids = {
  OpenAI: ['gpt-6-luna', 'gpt-6-sol', 'gpt-6-astra', 'gpt-6-terra'],
  Anthropic: ['claude-sonnet-5-5', 'claude-opus-5-5'],
  Gemini: ['gemini-4-neon', 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-pro-preview'],
}
const models = providers.flatMap((provider) => ids[provider].map((id) => ({
  provider, id, name: id, inputPricePerMillionUsd: 1, outputPricePerMillionUsd: 5,
  inputContextTokens: 1000, outputContextTokens: 500, checkedAt: before, missingChecks: 0,
})))
const catalog = { models, pendingModels: [], archivedModels: [], updatedAt: before,
  providerStatus: Object.fromEntries(providers.map((p) => [p, { checkedAt: before }])) }
const scans = Object.fromEntries(providers.map((p) => [p, { entries: models.filter((m) => m.provider === p)
  .map((record) => ({ id: record.id, record })) }]))
const entries = Object.fromEntries(models.map(({ id, provider }) => [provider === 'Gemini' ? 'gemini/' + id : id, {
  litellm_provider: channels[provider], mode: 'chat', input_cost_per_token: 1e-6, output_cost_per_token: 5e-6,
  max_input_tokens: 9999, max_output_tokens: 600, input_cost_per_token_batches: 4e-7,
}]))
const id = ids.OpenAI[0]
const lite = (change = {}) => ({ ...parseLiteLLM(JSON.stringify({ ...entries, ...change })), fetchedAt: checkedAt })
const changed = lite({ [id]: { ...entries[id], output_cost_per_token: 6e-6 } })
const failed = { ...scans, OpenAI: { error: 'timeout' } }
const run = (params = {}, previous = catalog) => syncCatalog(structuredClone(previous), {
  checkedAt, source: lite(), scans, ...params,
})
const luna = (result) => result.models.find((row) => row.id === id)
const fallback = (params = {}, previous) => run({ requested: 'fallback', scans: failed, source: changed, ...params }, previous)

describe('native channel matching and discovery', () => {
  it('normalizes prefixes and prices without confusing channels, tiers or aliases', () => {
    const source = lite({ ['azure/' + id]: { ...entries[id], litellm_provider: 'azure' },
      'vertex_ai/gemini-4-neon': { ...entries[id], litellm_provider: 'vertex_ai' },
      'openai/gpt-7-demo': { ...entries[id], input_cost_per_token: 1e-7 } })
    expect(source.index.size).toBe(models.length + 1)
    expect(source.index.get('Gemini:gemini-4-neon').inputPricePerMillionUsd).toBe(1)
    const other = { provider: 'OpenAI', id: 'gpt-7-demo-preview' }
    expect(matchModel(source, other)).toBeUndefined()
    expect(matchModel(source, other, new Map([['OpenAI:' + other.id, 'gpt-7-demo']])).inputPricePerMillionUsd).toBe(0.1)
    expect(run({ source }).pendingModels.map((row) => row.id)).toEqual(['gpt-7-demo'])
    expect(run({ source }).models).toHaveLength(models.length)
  })
  it('rejects structural changes and malformed input', () => {
    for (const bad of ['[]', 'null', '{', '{"models":{}}']) expect(() => parseLiteLLM(bad)).toThrow()
  })
  it('quarantines conflicting normalizations and never picks one arbitrarily', () => {
    const source = lite({ ['openai/' + id]: { ...entries[id], output_cost_per_token: 6e-6 } })
    expect(luna(fallback({ source })).priceSource).toBe('history')
    expect(source.conflicts).toEqual(['OpenAI:' + id])
  })
})

describe('price resolution', () => {
  it('keeps official prices on conflicts and reports limit differences', () => {
    const result = run({ source: changed, requested: 'fallback' })
    expect(luna(result)).toMatchObject({ priceSource: 'official', outputPricePerMillionUsd: 5, checkedAt })
    expect(result.sync.report.find((m) => m.id === id).differences).toHaveLength(3)
  })
  it('observes without applying and does not hide an official outage', () => {
    const result = run({ scans: failed, source: changed })
    expect(result.sync.mode).toBe('observe')
    expect(luna(result)).toMatchObject({ priceSource: 'history', outputPricePerMillionUsd: 5, checkedAt: before })
    expect(result.providerStatus.OpenAI.checkedAt).toBe(before)
  })
  it('isolates failed providers and calculates with actual backup prices without changing limits', () => {
    const result = fallback()
    expect(luna(result)).toMatchObject({ priceSource: 'litellm', outputPricePerMillionUsd: 6,
      inputContextTokens: 1000, outputContextTokens: 500, checkedAt: before, fallbackAt: checkedAt })
    expect(result.models.filter((m) => m.provider !== 'OpenAI').every((m) => m.checkedAt === checkedAt)).toBe(true)
    expect(calculateCosts([luna(result)], 1e6, 1e6, 2, 7)[0].totalCostUsd).toBe(14)
    expect(result.providerStatus.OpenAI.checkedAt).toBe(before)
  })
  it('preserves a parsed input price when only the output price is missing', () => {
    const page = 'Flagship models GPT-6 Luna Model ID gpt-6-luna Input price $1 Max output 500 Context window 1000 GPT-6 Sol Model ID gpt-6-sol Input price $1 Output price $5 Max output 500 Context window 1000 Specialized models'
    const partial = discoverOpenAI(page, 'url')[0]
    const result = fallback({ scans: { ...scans, OpenAI: { entries: [partial, ...scans.OpenAI.entries.slice(1)] } } })
    expect(luna(result).fieldSources).toEqual({ inputPricePerMillionUsd: 'official', outputPricePerMillionUsd: 'litellm' })
    expect(luna(result).outputPricePerMillionUsd).toBe(6)
    expect(result.models.filter((m) => m.priceSource === 'litellm')).toHaveLength(1)
  })
  it.each([null, 0, -1, '5', 8e-6, 1e-6])('rejects invalid or anomalous output price %s', (price) => {
    const source = lite({ [id]: { ...entries[id], output_cost_per_token: price } })
    expect(luna(fallback({ source }, fallback()))).toMatchObject({ priceSource: 'history', outputPricePerMillionUsd: 5 })
  })
  it('restores the official snapshot after double failure, switch-off and recovery', () => {
    const previous = fallback()
    for (const requested of ['off', 'observe', 'fallback']) {
      const result = run({ requested, scans: failed, source: undefined, sourceError: 'offline' }, previous)
      expect(luna(result).outputPricePerMillionUsd).toBe(5)
      expect(luna(result).fallbackAt).toBeUndefined()
    }
    const restored = luna(run({}, previous))
    expect(restored).toMatchObject({ priceSource: 'official', checkedAt })
    expect(restored.sourceVersion).toBeUndefined()
  })
})

describe('lifecycle, reporting and automatic rollout', () => {
  it('keeps the three restored Gemini models and pauses missing counts on repeated partial scans', () => {
    const partial = { ...scans, OpenAI: { entries: scans.OpenAI.entries.slice(1) },
      Gemini: { entries: scans.Gemini.entries.slice(0, 1) } }
    const result = fallback({ scans: partial }, fallback({ scans: partial }))
    expect(result.archivedModels).toEqual([])
    expect(result.models).toHaveLength(models.length)
    expect(result.models.every((m) => !m.missingChecks)).toBe(true)
  })
  it('archives only the last complete official price on a confirmed replacement', () => {
    const newer = { ...models[0], id: 'gpt-7-luna' }
    const scan = { entries: [{ id: newer.id, record: newer }, ...scans.OpenAI.entries.slice(1)] }
    const result = run({ scans: { ...scans, OpenAI: scan } }, fallback())
    expect(result.archivedModels[0]).toMatchObject({ id, outputPricePerMillionUsd: 5, checkedAt: before })
    expect(result.archivedModels[0].priceSource).toBeUndefined()
  })
  it('does not let a pending new ID invalidate other verified models after 72h', () => {
    const extra = { id: 'gpt-8-new', name: 'New', error: 'No verified limits' }
    const result = run({ scans: { ...scans, OpenAI: { entries: [...scans.OpenAI.entries, extra] } } })
    expect(result.providerStatus.OpenAI.checkedAt).toBe(checkedAt)
    expect(result.pendingModels.find((m) => m.id === extra.id)).toBeDefined()
    expect(evaluateHealth(result, now).errors).toEqual([])
  })
  it('applies the threshold to the official baseline across repeated fallback runs', () => {
    const source = lite({ [id]: { ...entries[id], output_cost_per_token: 7.5e-6 } })
    const result = fallback({ source })
    expect(luna(result).priceSource).toBe('litellm')
    const drift = lite({ [id]: { ...entries[id], output_cost_per_token: 8e-6 } })
    expect(luna(fallback({ source: drift }, result)).outputPricePerMillionUsd).toBe(5)
  })
  it('does not accept a fallback pair that contradicts the verified half', () => {
    const partial = { id, name: id, error: 'missing output', partial: { inputPricePerMillionUsd: 1.2 } }
    const result = fallback({ scans: { ...scans, OpenAI: { entries: [partial, ...scans.OpenAI.entries.slice(1)] } } })
    expect(luna(result)).toMatchObject({ inputPricePerMillionUsd: 1.2, outputPricePerMillionUsd: 5, priceSource: 'history' })
  })
  it('blocks invalid or duplicate data before publication', () => {
    expect(() => run({}, { ...catalog, models: [...models, models[0]] })).toThrow()
    expect(() => run({}, { ...catalog, models: [] })).toThrow()
  })
  it('warns on brief outages, fails at 72h and accepts official-only verification', () => {
    expect(evaluateHealth(fallback(), now).errors).toEqual([])
    const later = new Date(now + 48 * 3600e3).toISOString()
    expect(evaluateHealth(fallback({ checkedAt: later }), Date.parse(later)).errors).toHaveLength(1)
    const health = evaluateHealth(run({ source: undefined, sourceError: 'offline' }), now)
    expect(health.warnings.length).toBeGreaterThan(0)
    expect(health.errors).toEqual([])
  })
  it('promotes only after three distinct passing scheduled observations and honors explicit overrides', () => {
    const scheduled = (day, prev, params = {}) => run({ scheduled: true, checkedAt: checkedAt.replace('-18T', '-' + day + 'T'), ...params }, prev)
    const one = scheduled(18)
    expect(scheduled(18, one).sync.rollout.days).toBe(1)
    expect(run({}, one).sync.rollout.days).toBe(1)
    expect(scheduled(19, one, { source: changed }).sync.rollout.days).toBe(0)
    const three = scheduled(20, scheduled(19, one))
    expect(three.sync.mode).toBe('observe')
    expect(scheduled(21, three).sync.mode).toBe('fallback')
    expect(scheduled(21, three, { requested: 'off' }).sync.mode).toBe('off')
    expect(scheduled(21, three, { requested: 'observe' }).sync.mode).toBe('observe')
    expect(() => run({ requested: 'typo' })).toThrow()
  })
})
