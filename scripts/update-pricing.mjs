import { fetchLiteLLM } from './sources/litellm.mjs'
import { syncCatalog } from './sync-catalog.mjs'
import { selectMode } from './sync-config.mjs'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  discoverOpenAI, discoverAnthropic, discoverGeminiIndex,
  parseGeminiDetail, parseGeminiPrice, geminiCandidate,
} from './catalog-core.mjs'

const root = resolve(import.meta.dirname, '..')
const priceFile = resolve(root, 'src/data/pricing.json')
const rateFile = resolve(root, 'src/data/exchange-rate.json')
const now = new Date()
const checkedAt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
}).format(now).replace(' ', 'T') + '+08:00'

const sources = {
  OpenAI: 'https://developers.openai.com/api/docs/models',
  Anthropic: 'https://platform.claude.com/docs/en/models/overview',
  geminiModels: 'https://aistudio.google.com/docs/models',
  geminiPricing: 'https://aistudio.google.com/docs/pricing',
  pbcList: 'https://www.pbc.gov.cn/zhengcehuobisi/125207/125217/125925/17105-1.html',
}

async function fetchText(label, url) {
  let lastError
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': 'AI-API-Price-Assistant/2.0 official-source-checker' },
        signal: AbortSignal.timeout(20_000),
      })
      if (!response.ok) throw new Error(`${label} HTTP ${response.status}: ${url}`)
      return await response.text()
    } catch (error) {
      lastError = error
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, [2_000, 5_000][attempt]))
    }
  }
  throw new Error(`${label} unavailable after three attempts: ${lastError.message}`)
}

function plainText(html) {
  return html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ')
}

async function updateRate(previous) {
  const list = await fetchText('PBC exchange-rate list', sources.pbcList)
  const link = list.match(/href="([^"]+)"[^>]*>[^<]*人民币汇率中间价公告/)
  if (!link) throw new Error('PBC latest central-parity announcement link not found')
  const url = new URL(link[1], sources.pbcList).toString()
  const announcement = plainText(await fetchText('PBC exchange-rate announcement', url))
  const value = announcement.match(/1美元对人民币\s*([\d.]+)元/)
  const date = announcement.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/)
  if (!value || !date || !(Number(value[1]) > 0)) throw new Error('PBC USD/CNY rate or date not found')
  return { ...previous, usdToCny: Number(value[1]), sourceUrl: url, checkedAt,
    effectiveDate: `${date[1]}-${date[2].padStart(2, '0')}-${date[3].padStart(2, '0')}` }
}

async function scanGemini(catalog) {
  const [index, pricing] = await Promise.allSettled([
    fetchText('Gemini models', sources.geminiModels + '.md'),
    fetchText('Gemini pricing', sources.geminiPricing + '.md'),
  ])
  if (index.status === 'rejected') throw index.reason
  const items = discoverGeminiIndex(index.value)
  const superseded = new Set(catalog.archivedModels
    .filter((m) => m.provider === 'Gemini' && m.archiveReason === '被同系列新版取代')
    .map((m) => m.id))
  return Promise.all(items.filter((item) => !superseded.has(item.id)).map(async (item) => {
    const errors = []
    let limits, price
    try {
      const detail = await fetchText(item.id, sources.geminiModels + '/' + item.id + '.md')
      limits = parseGeminiDetail(detail, item.id)
    } catch (error) { errors.push(error.message) }
    try {
      if (pricing.status === 'rejected') throw pricing.reason
      price = parseGeminiPrice(pricing.value, item.id, now)
      if (!errors.length) return { id: item.id, record: geminiCandidate(item, price, limits, sources.geminiPricing) }
    } catch (error) { errors.push(error.message) }
    return { ...item, partial: { ...price, ...limits }, error: errors.join(', ') }
  }))
}

async function scan(getEntries) {
  try { return { entries: await getEntries() } }
  catch (error) { return { error: error.message } }
}

async function save(path, data) {
  const temp = path + '.' + process.pid + '.tmp'
  await writeFile(temp, JSON.stringify(data, null, 2) + '\n')
  await rename(temp, path)
}

async function main() {
  const previous = JSON.parse(await readFile(priceFile, 'utf8'))
  const rate = JSON.parse(await readFile(rateFile, 'utf8'))
  const requested = process.env.LITELLM_MODE
  const scheduled = process.env.GITHUB_EVENT_NAME === 'schedule'
  const mode = selectMode(requested, previous.sync?.rollout)
  const [OpenAI, Anthropic, Gemini, lite, nextRate] = await Promise.all([
    scan(async () => discoverOpenAI(await fetchText('OpenAI models', sources.OpenAI), sources.OpenAI)),
    scan(async () => discoverAnthropic(await fetchText('Anthropic models', sources.Anthropic + '.md'), sources.Anthropic)),
    scan(() => scanGemini(previous)),
    mode === 'off' ? {} : fetchLiteLLM(fetchText).then((source) => ({ source }), (e) => ({ sourceError: e.message })),
    updateRate(rate).then((value) => ({ value }), (e) => ({ rateError: e.message })),
  ])
  const result = syncCatalog(previous, { checkedAt, scans: { OpenAI, Anthropic, Gemini },
    ...lite, rateError: nextRate.rateError, requested, scheduled })
  if (process.argv.includes('--dry-run')) {
    console.log(JSON.stringify(result, null, 2))
    return
  }
  await save(priceFile, result)
  if (nextRate.value) await save(rateFile, nextRate.value)
  console.log(mode, checkedAt, result.sync.verified, 'official records verified')
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
