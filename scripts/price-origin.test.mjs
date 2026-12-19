import { afterEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import App from '../src/App.tsx'

vi.mock('../src/data/pricing.json', () => {
  const date = '2026-12-18T00:00:00+08:00'
  const model = { id: 'gpt-demo', provider: 'OpenAI', name: 'Test Model', inputPricePerMillionUsd: 1,
    outputPricePerMillionUsd: 2, checkedAt: date, inputContextTokens: 1000, outputContextTokens: 500 }
  return { default: {
    updatedAt: date, issues: [], providerStatus: {}, sync: { mode: 'fallback', fetchedAt: date },
    models: [{ ...model, fallbackAt: date, priceSource: 'litellm', syncStatus: 'fallback',
      fieldSources: { inputPricePerMillionUsd: 'official', outputPricePerMillionUsd: 'litellm' } }],
    archivedModels: [{ ...model, id: 'archived', archiveReason: '历史记录' }],
  } }
})

afterEach(() => vi.unstubAllGlobals())

it.each(['/prices', '/calculator', '/archive'])('renders correct provenance for %s', (pathname) => {
  vi.stubGlobal('window', { location: { pathname } })
  const html = renderToStaticMarkup(createElement(App))
  if (pathname === '/archive') {
    expect(html).toContain('历史记录')
    expect(html).not.toContain('LiteLLM')
  } else {
    expect(html).toContain('输入 官方 · 输出 LiteLLM 备用')
    if (pathname === '/prices') expect(html).toContain('备用价获取')
  }
})
