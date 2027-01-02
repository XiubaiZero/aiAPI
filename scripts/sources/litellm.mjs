import { createHash } from 'node:crypto'
import { config } from '../sync-config.mjs'

const channels = new Map([['openai', 'OpenAI'], ['anthropic', 'Anthropic'], ['gemini', 'Gemini']])
const perMillion = (n) => Number.isFinite(n) && n > 0 ? Number((n * 1e6).toPrecision(12)) : null

export function parseLiteLLM(text) {
  const json = JSON.parse(text)
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('LiteLLM 格式异常')
  const index = new Map()
  const conflicts = new Set()
  for (const [key, item] of Object.entries(json)) {
    const channel = item?.litellm_provider
    const provider = channels.get(channel)
    if (!provider || !['chat', 'responses'].includes(item.mode)) continue
    const id = key.startsWith(channel + '/') ? key.slice(channel.length + 1) : key
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(id) || item.alias_of) continue
    if (item.supported_output_modalities && (!Array.isArray(item.supported_output_modalities) ||
      !item.supported_output_modalities.includes('text'))) continue
    if (item.deprecation_date != null && typeof item.deprecation_date !== 'string') continue
    const identity = provider + ':' + id
    const record = {
      provider, id, inputPricePerMillionUsd: perMillion(item.input_cost_per_token),
      outputPricePerMillionUsd: perMillion(item.output_cost_per_token),
      inputContextTokens: Number.isSafeInteger(item.max_input_tokens) ? item.max_input_tokens : null,
      outputContextTokens: Number.isSafeInteger(item.max_output_tokens) ? item.max_output_tokens : null,
      deprecationDate: item.deprecation_date,
    }
    if (index.has(identity) && JSON.stringify(index.get(identity)) !== JSON.stringify(record)) {
      conflicts.add(identity)
    } else index.set(identity, record)
  }
  for (const key of conflicts) index.delete(key)
  if (!index.size) throw new Error('LiteLLM 未找到可匹配的原厂文本模型')
  const version = createHash('sha256').update(text).digest('hex')
  return { index, conflicts: [...conflicts], version }
}

export async function fetchLiteLLM(fetchText) {
  const text = await fetchText('LiteLLM', config.url)
  return { ...parseLiteLLM(text), fetchedAt: new Date().toISOString() }
}
