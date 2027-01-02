import { config } from './sync-config.mjs'

export function matchModel(source, model, aliases = config.aliases) {
  const key = model.provider + ':' + model.id
  if (!source || source.conflicts.includes(key)) return
  return source.index.get(key) ?? (aliases.has(key) ? source.index.get(model.provider + ':' + aliases.get(key)) : undefined)
}

// This filter only limits discovery noise. It is never used for matching prices.
const patterns = {
  OpenAI: /^gpt-(\d+)(?:\.\d+)?(?:-[a-z]+)?$/,
  Anthropic: /^claude-[a-z]+-(\d+)(?:-\d+)?$/,
  Gemini: /^gemini-(\d+)(?:\.\d+)?-[a-z]+(?:-lite)?(?:-preview)?$/,
}

export function discoverCandidates(source, catalog) {
  if (!source) return []
  const known = [...catalog.models, ...catalog.archivedModels, ...catalog.pendingModels]
  const identities = new Set(known.map((row) => row.provider + ':' + row.id))
  for (const [key, target] of config.aliases) identities.add(key.split(':')[0] + ':' + target)
  const newest = {}
  for (const { provider, id } of catalog.models) {
    const major = Number(id.match(patterns[provider])?.[1] ?? 0)
    newest[provider] = Math.max(major, newest[provider] ?? 0)
  }
  const candidates = []
  for (const [key, { provider, id, deprecationDate }] of source.index) {
    if (identities.has(key) || deprecationDate || /-(?:live|audio|image|tts|transcribe|robotics|realtime)\b/.test(id)) continue
    const match = id.match(patterns[provider])
    if (!match || Number(match[1]) < newest[provider]) continue
    candidates.push({ provider, id, name: id, reason: 'LiteLLM 候选，等待官方核验', source: 'litellm' })
  }
  return candidates.sort((a, b) => a.id.localeCompare(b.id))
}
