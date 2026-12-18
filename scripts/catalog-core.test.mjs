import { describe, expect, it } from 'vitest'
import {
  discoverOpenAI, discoverAnthropic, discoverGeminiIndex,
  parseGeminiDetail, parseGeminiPrice, reconcileProvider,
} from './catalog-core.mjs'

const date = '2026-09-30T12:00:00+08:00'
const old = { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', provider: 'OpenAI',
  inputPricePerMillionUsd: 0.2, outputPricePerMillionUsd: 1.2,
  inputContextTokens: 1_050_000, outputContextTokens: 128_000,
  checkedAt: '2026-09-22T04:11:06+08:00', sourceUrl: 'https://developers.openai.com/api/docs/models', note: '' }

describe('official catalog discovery', () => {
  it('discovers new OpenAI model IDs and prices without a hardcoded allowlist', () => {
    const page = 'Flagship models Astra GPT-6 Astra Model ID gpt-6-astra Reasoning high Input price $10 Output price $50 Max output 128K tokens Context window 1.05M Tools New GPT-7 Luna Model ID gpt-7-luna Reasoning medium Input price $0.2 Output price $1 Max output 128K tokens Context window 1.05M Specialized models'
    const entries = discoverOpenAI(page, 'https://developers.openai.com/api/docs/models')
    expect(entries.map((entry) => entry.id)).toEqual(['gpt-6-astra', 'gpt-7-luna'])
    expect(entries[1].record.name).toBe('GPT-7 Luna')
    expect(entries[1].record.outputPricePerMillionUsd).toBe(1)
  })

  it('aligns Anthropic values with the official API ID column after a new model is inserted', () => {
    const page = `## Latest models
| Feature | Claude Fable 5.1 | Claude Opus 5.5 | Claude Haiku 5.5 |
| --- | --- | --- | --- |
| [Pricing](/docs/pricing) | $10 / input MTok, $50 / output MTok | | From $0.10 / input MTok, From $0.50 / output MTok |
| Claude API ID | \`claude-fable-5-1\` | \`claude-opus-5-5\` | \`claude-haiku-5-5\` |
| [Context window](/docs/context) | 1M tokens | 1M tokens | 1M tokens |
| Max output | 128K tokens | 128K tokens | 128K tokens |
## All models`
    const entries = discoverAnthropic(page, 'https://platform.claude.com/docs/en/models/overview')
    expect(entries.map((entry) => [entry.id, entry.record?.inputPricePerMillionUsd])).toEqual([
      ['claude-fable-5-1', 10], ['claude-opus-5-5', undefined], ['claude-haiku-5-5', 0.1],
    ])
    expect(entries[1].error).toContain('claude-opus-5-5')
    expect(entries[2].record).toMatchObject({ outputPricePerMillionUsd: 0.5, outputContextTokens: 128000 })
    expect(entries[2].record.note).toContain('起价')
  })

  it('matches a Gemini endpoint to its detail page and Standard paid price', () => {
    const index = `## All Gemini 4 models {#all-gemini-4-models}
<table>
<tr><th>Model</th><th>Endpoint</th></tr>
<tr><td>[Gemini 4 Carbon](/docs/models/gemini-4-carbon)</td><td>\`gemini-4-carbon\`</td></tr>
<tr><td>Gemini 4 Neon</td><td>\`gemini-4-neon\`</td></tr>
<tr><td>Gemini 4 Argon (Deprecated)</td><td>\`gemini-4-argon\`</td></tr>
<tr><td>Gemini 4 Live (WebSocket only)</td><td>\`gemini-4-live\`</td></tr>
</table>
## All Gemini 3 models
<table><tr><th>Model</th><th>Endpoint</th></tr>
<tr><td>Gemini 3.8 Flash</td><td>\`gemini-3.8-flash\`</td></tr>
<tr><td>Gemini 3.5 Flash-Lite</td><td>\`gemini-3.5-flash-lite\`</td></tr>
<tr><td>Gemini 3.1 Pro</td><td>\`gemini-3.1-pro-preview\`</td></tr>
<tr><td>Gemini 3.5 Transcribe</td><td>\`gemini-3.5-transcribe\`</td></tr>
<tr><td>Gemini 4 Carbon</td><td>\`gemini-4-carbon\`</td></tr></table>
## Unrelated models
<table><tr><th>Model</th><th>Endpoint</th></tr>
<tr><td>Gemini 9 Demo</td><td>\`gemini-9-demo\`</td></tr></table>`
    expect(discoverGeminiIndex(index).map((entry) => entry.id)).toEqual([
      'gemini-4-carbon', 'gemini-4-neon', 'gemini-3.8-flash',
      'gemini-3.5-flash-lite', 'gemini-3.1-pro-preview',
    ])
    const detail = `<table>
<tr><th>Model code</th><th>\`gemini-4-carbon\`</th></tr>
<tr><td>Token limits[[*]](/docs/tokens)</td><td>**Context window (unified input and output token limit)**
1,048,576
**Max output**
65,536 (default synchronous) / up to 1,048,576 (with long decode)</td></tr>
</table>`
    expect(parseGeminiDetail(detail, 'gemini-4-carbon')).toEqual({ inputContextTokens: 1048576, outputContextTokens: 65536 })
    expect(() => parseGeminiDetail(detail, 'gemini-4-neon')).toThrow('does not confirm')
    const prices = `See [Gemini 4 Carbon](/docs/pricing#gemini-4-carbon).
## Gemini 4 Carbon {#gemini-4-carbon}
Standard

<table>
<tr><th>Feature</th><th>Free Tier</th><th>Paid Tier, per 1M tokens in USD</th></tr>
<tr><td>Input price</td><td>$0</td><td>$0.75 through December 31, 2026. $1.50 starting January 1, 2027.</td></tr>
<tr><td>Output price (including thinking tokens)</td><td>$0</td><td>$3.75 through December 31, 2026. $7.50 starting January 1, 2027.</td></tr>
</table>
Batch
<table><tr><td>Input price</td><td>$0.30</td></tr></table>`
    expect(parseGeminiPrice(prices, 'gemini-4-carbon', new Date('2026-09-30'))).toEqual({ inputPricePerMillionUsd: 0.75, outputPricePerMillionUsd: 3.75 })
    expect(parseGeminiPrice(prices, 'gemini-4-carbon', new Date('2027-01-02'))).toEqual({ inputPricePerMillionUsd: 1.5, outputPricePerMillionUsd: 7.5 })
  })
})

describe('catalog reconciliation', () => {
  const catalog = { models: [old], archivedModels: [], pendingModels: [] }
  it('updates a name in place and archives a superseded ID', () => {
    const renamed = { ...old, id: 'gpt-6-luna', name: 'GPT-6 Luna', inputPricePerMillionUsd: 0.1 }
    const result = reconcileProvider(catalog, 'OpenAI', [{ id: renamed.id, record: renamed }], date)
    expect(result.models.map((model) => model.id)).toEqual(['gpt-6-luna'])
    expect(result.archivedModels[0].id).toBe('gpt-5.6-luna')
    expect(result.archivedModels[0].checkedAt).toBe(old.checkedAt)
    const sameId = reconcileProvider(result, 'OpenAI', [{ id: renamed.id, record: { ...renamed, name: 'GPT-6 Luna New Name' } }], date)
    expect(sameId.models.find((model) => model.id === renamed.id).name).toBe('GPT-6 Luna New Name')
    expect(sameId.archivedModels).toHaveLength(1)
  })

  it('keeps last verified data when a listed model has no parseable price', () => {
    const result = reconcileProvider(catalog, 'OpenAI', [{ id: old.id, name: old.name, error: 'price missing' }], date)
    expect(result.models[0].checkedAt).toBe(old.checkedAt)
    expect(result.pendingModels[0].id).toBe(old.id)
  })

  it('requires two successful scans before archiving a vanished model', () => {
    const first = reconcileProvider(catalog, 'OpenAI', [{ id: 'gpt-8-astra', record: { ...old, id: 'gpt-8-astra', name: 'GPT-8 Astra' } }], date)
    expect(first.models.some((model) => model.id === old.id)).toBe(true)
    const second = reconcileProvider(first, 'OpenAI', [{ id: 'gpt-8-astra', record: { ...old, id: 'gpt-8-astra', name: 'GPT-8 Astra' } }], date)
    expect(second.models.some((model) => model.id === old.id)).toBe(false)
    expect(second.archivedModels.find((model) => model.id === old.id)?.archiveReason).toContain('连续两次')
  })
})

describe('Gemini archive regression', () => {
  const model = { ...old, id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', provider: 'Gemini', missingChecks: 0 }
  const later = '2026-12-19T12:00:00+08:00'

  it('does not count repeated partial reads as evidence of retirement', () => {
    const catalog = { models: [model], archivedModels: [], pendingModels: [] }
    const onlyNewFamily = ['gemini-4-carbon', 'gemini-4-neon'].map((id) =>
      ({ id, record: { ...model, id } }))
    const first = reconcileProvider(catalog, 'Gemini', onlyNewFamily, date)
    const second = reconcileProvider(first, 'Gemini', onlyNewFamily, later)
    expect(second.models.find((row) => row.id === model.id)).toEqual(model)
    expect(second.archivedModels).toEqual([])
  })

  it('keeps a listed older model active alongside a newer model in its family', () => {
    const newer = { ...model, id: 'gemini-5-flash' }
    const result = reconcileProvider({ models: [model] }, 'Gemini', [
      { id: model.id, record: model }, { id: newer.id, record: newer },
    ], later)
    expect(result.models.map(({ id }) => id)).toEqual([model.id, newer.id])
    expect(result.archivedModels).toEqual([])
  })

  it('reactivates a verified false miss without reopening a prior replacement', () => {
    const disappeared = { ...model, missingChecks: 2, archivedAt: date,
      archiveReason: '连续两次未出现在官方当前目录' }
    const replaced = { ...model, id: 'gemini-3.6-flash', archivedAt: date,
      archiveReason: '被同系列新版取代' }
    const result = reconcileProvider({ models: [], archivedModels: [disappeared, replaced] }, 'Gemini', [
      { id: model.id, record: model }, { id: replaced.id, record: { ...model, id: replaced.id } },
    ], later)
    expect(result.models).toEqual([{ ...model, firstSeenAt: later, checkedAt: later }])
    expect(result.archivedModels).toEqual([replaced])
  })
})
