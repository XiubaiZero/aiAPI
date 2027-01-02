export const config = {
  maxPriceChange: 0.5,
  maxCatalogDrop: 0.2,
  staleHours: 72,
  observations: 3,
  url: 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json',
  // Keys are "Provider:native-id", values are reviewed, same-channel LiteLLM IDs.
  aliases: new Map(),
}

export function selectMode(requested, rollout = {}) {
  if (requested && !['off', 'observe', 'fallback'].includes(requested)) {
    throw new Error('Invalid LITELLM_MODE (off, observe, fallback)')
  }
  return requested || (rollout.ready ? 'fallback' : 'observe')
}

// Only distinct, clean scheduled days advance the automatic rollout.
// Explicit modes pin the operator's choice and reset automatic promotion.
export function nextRollout(previous = {}, { requested, scheduled, clean, day }) {
  if (requested) return { days: 0 }
  if (previous.ready || !scheduled) return previous
  if (!clean) return { days: 0, lastDay: day }
  if (previous.lastDay === day) return previous
  const days = (previous.days ?? 0) + 1
  return { days, lastDay: day, ready: days >= config.observations }
}
