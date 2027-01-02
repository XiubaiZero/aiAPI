export const providers = ['OpenAI', 'Anthropic', 'Gemini']

export function plainText(html) {
  return html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ')
}

function tokens(value, unit = '') {
  const count = Number(value.replace(/,/g, ''))
  return count * (unit.toLowerCase() === 'm' ? 1_000_000 : unit.toLowerCase() === 'k' ? 1_000 : 1)
}

function valid(candidate) {
  return [candidate.inputPricePerMillionUsd, candidate.outputPricePerMillionUsd,
    candidate.inputContextTokens, candidate.outputContextTokens]
    .every((value) => Number.isFinite(value) && value > 0)
}

function candidate(id, name, provider, sourceUrl, note, values) {
  const record = { id, name, provider, sourceUrl, note, ...values }
  if (!valid(record)) throw Object.assign(new Error(`Incomplete official price or token limits for ${id}`), { partial: values })
  return record
}

export function discoverOpenAI(html, sourceUrl) {
  const text = plainText(html)
  const start = text.indexOf('Flagship models')
  const end = text.indexOf('Specialized models', start)
  if (start < 0 || end < start) throw new Error('OpenAI flagship catalog not found')
  const section = text.slice(start, end)
  const matches = [...section.matchAll(/Model ID\s+(gpt-[a-z0-9.-]+)/gi)]
  if (matches.length < 2) throw new Error('OpenAI flagship catalog is incomplete')
  return matches.map((match, index) => {
    const id = match[1]
    const block = section.slice(match.index, matches[index + 1]?.index ?? section.length)
    const heading = section.slice(index ? matches[index - 1].index + matches[index - 1][0].length : 0, match.index)
    const names = [...heading.matchAll(/GPT-[\d.]+\s+[A-Za-z][A-Za-z-]*/g)]
    const name = names.at(-1)?.[0] ?? id.toUpperCase()
    try {
      const input = block.match(/Input price\s*\$([\d.]+)/i)?.[1]
      const output = block.match(/Output price\s*\$([\d.]+)/i)?.[1]
      const max = block.match(/Max output\s*([\d,.]+)\s*([kKmM])?/i)
      const context = block.match(/Context window\s*([\d,.]+)\s*([kKmM])?/i)
      return { id, record: candidate(id, name, 'OpenAI', sourceUrl,
        '标准文本 token 定价；缓存、Fast 模式及工具调用另计。', {
          inputPricePerMillionUsd: Number(input), outputPricePerMillionUsd: Number(output),
          inputContextTokens: tokens(context?.[1] ?? 'NaN', context?.[2]),
          outputContextTokens: tokens(max?.[1] ?? 'NaN', max?.[2]),
        }) }
    } catch (error) { return { id, name, error: error.message, partial: error.partial } }
  })
}

function documentSection(document, heading) {
  const match = heading.exec(document)
  return match ? document.slice(match.index + match[0].length).split(/^##\s+/m)[0] : ''
}

function cellText(cell) {
  return plainText(cell.replace(/\[([^\]]*)\]\([^)]+\)/g, '$1').replace(/[`*]/g, '')).trim()
}

function htmlRows(table) {
  return [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(([, row]) =>
    [...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(([, cell]) => cellText(cell)))
}

function tokenCount(text) {
  const match = text?.match(/^([\d,.]+)\s*([kKmM])?\b/)
  return match ? tokens(match[1], match[2]) : NaN
}

export function discoverAnthropic(markdown, sourceUrl) {
  const section = documentSection(markdown, /^##[ \t]+(?:Latest models|Compare models)[ \t]*\r?$/im)
  const table = section.match(/^\|\s*Feature\s*\|[^\n]*(?:\n\|[^\n]*)*/m)?.[0] ?? ''
  const rows = new Map(table.split('\n').filter(Boolean).map((line) => {
    const [label, ...values] = line.trim().slice(1, -1).split('|').map(cellText)
    return [label, values]
  }))
  const names = rows.get('Feature') ?? []
  const ids = rows.get('Claude API ID') ?? []
  if (ids.length < 2 || names.length !== ids.length || new Set(ids).size !== ids.length ||
      ids.some((id) => !/^claude-[a-z0-9-]+$/.test(id)) || names.some((name) => !name)) {
    throw new Error('Anthropic comparison table or model IDs are incomplete')
  }
  const prices = rows.get('Pricing') ?? []
  const contexts = rows.get('Context window') ?? []
  const outputs = rows.get('Max output') ?? []
  // A missing column must not move another model's price or limit into this one.
  const cell = (row, index) => row.length === ids.length ? row[index] : undefined
  return ids.map((id, index) => {
    const name = names[index]
    const price = cell(prices, index) ?? ''
    const input = price.match(/\$([\d.]+)\s*\/\s*input\s*MTok/i)?.[1]
    const output = price.match(/\$([\d.]+)\s*\/\s*output\s*MTok/i)?.[1]
    const note = /\bFrom\s*\$/i.test(price)
      ? '官方标准文本 token 起价，长上下文和缓存另计。'
      : '标准文本 token 定价；Prompt Cache 读写另计。'
    try {
      return { id, record: candidate(id, name, 'Anthropic', sourceUrl, note, {
        inputPricePerMillionUsd: Number(input),
        outputPricePerMillionUsd: Number(output),
        inputContextTokens: tokenCount(cell(contexts, index)),
        outputContextTokens: tokenCount(cell(outputs, index)),
      }) }
    } catch (error) { return { id, name, error: error.message, partial: error.partial } }
  })
}

export function discoverGeminiIndex(markdown) {
  const sections = markdown.split(/^##[ \t]+/m).slice(1)
    .filter((section) => /^All Gemini [\d.]+ models\b/i.test(section))
  const rows = sections.flatMap((section) => [...section.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)]
    .map(([table]) => htmlRows(table))
    .filter((table) => table.some(([model, endpoint]) => /^Model$/i.test(model) && /^Endpoint$/i.test(endpoint)))
    .flat())
  const items = rows
    .filter(([name, id]) => /^gemini-[\d.]+-[a-z0-9-]+$/.test(id) &&
      !/\b(?:deprecated|websocket|audio|image|tts|transcribe)\b/i.test(name) &&
      !/-(?:live|audio|image|tts|transcribe|robotics|computer-use)(?:-|$)/i.test(id))
    .map(([name, id]) => ({ id, name: id.endsWith('-preview') && !/\bpreview\b/i.test(name) ? `${name} Preview` : name }))
  const unique = [...new Map(items.map((item) => [item.id, item])).values()]
  if (unique.length < 2) throw new Error('Gemini text model endpoint list is incomplete')
  return unique
}

export function parseGeminiDetail(markdown, id) {
  const rows = [...markdown.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)]
    .map(([table]) => htmlRows(table))
    .find((table) => table.some(([label, code]) => label === 'Model code' && code === id))
  if (!rows) throw new Error(`Gemini model page does not confirm ${id}`)
  const limits = rows.find(([label]) => /^Token limits\b/i.test(label))?.[1] ?? ''
  const context = limits.match(/(?:Input token limit|Context window(?:\s*\([^)]*\))?)\s+(.+)/i)?.[1]
  const output = limits.match(/(?:Output token limit|Max output)\s+(.+)/i)?.[1]
  const inputContextTokens = tokenCount(context)
  const outputContextTokens = tokenCount(output)
  if (!(inputContextTokens > 0 && outputContextTokens > 0)) throw new Error(`Gemini token limits not found for ${id}`)
  return { inputContextTokens, outputContextTokens }
}

function currentGeminiPrice(row, now) {
  const prices = [...row.matchAll(/\$([\d.]+)/g)].map((match) => Number(match[1]))
  const futureDate = row.match(/starting ([A-Z][a-z]+ \d{1,2}, \d{4})/)
  return futureDate && now >= new Date(futureDate[1]) && prices.length > 1 ? prices[1] : prices[0]
}

export function parseGeminiPrice(markdown, id, now) {
  const section = markdown.split(/^##[ \t]+/m).slice(1)
    .find((entry) => entry.split('\n', 1)[0].trimEnd().endsWith(`{#${id}}`))
  if (!section) throw new Error(`Gemini pricing page does not list ${id}`)
  const table = section.match(/^Standard[ \t]*(?:\r?\n\s*)?(<table\b[^>]*>[\s\S]*?<\/table>)/m)?.[1] ?? ''
  const rows = htmlRows(table)
  const paid = rows[0]?.findIndex((label) => /^Paid Tier\b/i.test(label)) ?? -1
  const input = rows.find(([label]) => /^Input price\b/i.test(label))?.[paid]
  const output = rows.find(([label]) => /^Output price\b/i.test(label))?.[paid]
  if (!(paid > 0 && (input || output))) {
    throw new Error(`Gemini Standard pricing rows changed for ${id}`)
  }
  return {
    inputPricePerMillionUsd: currentGeminiPrice(input ?? '', now),
    outputPricePerMillionUsd: currentGeminiPrice(output ?? '', now),
  }
}

export function geminiCandidate(item, price, limits, sourceUrl) {
  const note = item.id.includes('-pro-')
    ? '短上下文标准文本价格；超过 20 万 token 的请求、缓存及 Batch 另计。'
    : '标准文本 token 价格；缓存、Batch、其他模态及优惠期限以官方页面为准。'
  return candidate(item.id, item.name, 'Gemini', sourceUrl, note, { ...price, ...limits })
}

export function familyKey(model) {
  if (model.provider === 'OpenAI') return `OpenAI:${model.id.match(/^gpt-[\d.]+-([a-z]+)/)?.[1] ?? model.id}`
  if (model.provider === 'Anthropic') return `Anthropic:${model.id.match(/^claude-([a-z]+)-/)?.[1] ?? model.id}`
  const family = model.id.replace(/^gemini-[\d.]+-/, '')
  return `Gemini:${family.match(/^(flash-lite|flash|pro)(?:-|$)/)?.[1] ?? family.replace(/-preview(?:-.+)?$/, '')}`
}

function version(model) {
  const match = model.provider === 'Anthropic'
    ? model.id.match(/^claude-[a-z]+-(\d+)-(\d+)/)
    : model.id.match(/^(?:gpt|gemini)-([\d.]+)/)
  return (match?.slice(1) ?? []).flatMap((part) => part.split('.').map(Number))
}

export function compareVersion(a, b) {
  const left = version(a); const right = version(b)
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    if ((left[i] ?? 0) !== (right[i] ?? 0)) return (left[i] ?? 0) - (right[i] ?? 0)
  }
  return Number(!a.id.endsWith('-preview')) - Number(!b.id.endsWith('-preview'))
}

export function reconcileProvider(catalog, provider, discovered, checkedAt, { freeze = false } = {}) {
  const active = [...catalog.models]
  const archived = [...(catalog.archivedModels ?? [])]
  const seen = new Set(discovered.map(({ id }) => id))
  const verified = discovered.filter((item) => item.record).map((item) => item.record)
  const pending = discovered.filter((item) => item.error).map(({ id, name, error }) => ({ id, name, provider, reason: error }))
  for (const record of verified) {
    const priorIndex = active.findIndex((item) => item.id === record.id && item.provider === provider)
    const archiveIndex = archived.findIndex((item) => item.id === record.id && item.provider === provider)
    // Keep intentionally superseded Gemini rows in history. A renewed listing
    // is enough to repair a missed-discovery archive, not a prior replacement.
    if (provider === 'Gemini' && priorIndex < 0 && archived[archiveIndex]?.archiveReason === '被同系列新版取代') continue
    const prior = priorIndex >= 0 ? active[priorIndex] : archiveIndex >= 0 ? archived[archiveIndex] : undefined
    const updated = { ...prior, ...record, firstSeenAt: prior?.firstSeenAt ?? checkedAt,
      checkedAt, missingChecks: 0 }
    if (priorIndex >= 0) active.splice(priorIndex, 1)
    if (archiveIndex >= 0) archived.splice(archiveIndex, 1)
    active.push(updated)
  }
  const winners = new Map()
  for (const record of verified) {
    const family = familyKey(record)
    if (!winners.has(family) || compareVersion(record, winners.get(family)) > 0) winners.set(family, record)
  }
  for (let index = active.length - 1; index >= 0; index -= 1) {
    const model = active[index]
    if (model.provider !== provider) continue
    // A partial Gemini directory can look valid. Missing or newer rows alone
    // are not lifecycle evidence; preserve the last officially verified record.
    if (provider === 'Gemini' || freeze) {
      if (seen.has(model.id)) active[index] = { ...model, missingChecks: 0 }
      continue
    }
    const winner = winners.get(familyKey(model))
    const superseded = winner && winner.id !== model.id && compareVersion(winner, model) > 0
    const missingChecks = seen.has(model.id) ? 0 : (model.missingChecks ?? 0) + 1
    if (!superseded && missingChecks < 2) {
      active[index] = { ...model, missingChecks }
      continue
    }
    active.splice(index, 1)
    archived.push({ ...model, missingChecks, archivedAt: model.archivedAt ?? checkedAt,
      archiveReason: superseded ? '被同系列新版取代' : '连续两次未出现在官方当前目录' })
  }
  for (const model of active) {
    if (model.provider === provider) {
      delete model.archivedAt
      delete model.archiveReason
    }
  }
  return { models: active, archivedModels: archived, pendingModels: [
    ...(catalog.pendingModels ?? []).filter((item) => item.provider !== provider), ...pending,
  ] }
}
