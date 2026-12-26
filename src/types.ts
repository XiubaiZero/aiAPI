export type Provider = 'OpenAI' | 'Anthropic' | 'Gemini'

export type PriceSource = 'official' | 'history' | 'litellm'
type PriceField = 'inputPricePerMillionUsd' | 'outputPricePerMillionUsd'

export interface ModelPrice {
  id: string
  name: string
  provider: Provider
  inputContextTokens: number
  outputContextTokens: number
  inputPricePerMillionUsd: number
  outputPricePerMillionUsd: number
  sourceUrl: string
  checkedAt: string
  note: string
  priceSource?: PriceSource
  fieldSources?: Record<PriceField, PriceSource>
  lastOfficialPrice?: Record<PriceField, number>
  syncStatus?: 'verified' | 'fallback' | 'history' | 'review'
  fallbackAt?: string
  fallbackReason?: string
  sourceVersion?: string
  firstSeenAt?: string
  missingChecks?: number
  archivedAt?: string
  archiveReason?: string
}

export interface PricingCatalog {
  updatedAt: string
  models: ModelPrice[]
  archivedModels: ModelPrice[]
  pendingModels: Array<{ id: string; name: string; provider: Provider; reason: string; source?: string }>
  providerStatus: Partial<Record<Provider, { checkedAt: string | null; lastAttemptAt: string; failureSince?: string; reliableCount?: number }>>
  sync?: { mode: 'off' | 'observe' | 'fallback'; fetchedAt?: string; sourceVersion?: string }
  issues: Array<{ provider: string; message: string }>
}

export interface ExchangeRate {
  usdToCny: number
  sourceUrl: string
  checkedAt: string
  effectiveDate?: string
  note: string
}

export interface CostResult {
  model: ModelPrice
  inputCostUsd: number
  outputCostUsd: number
  totalCostUsd: number
  totalCostCny: number
}
