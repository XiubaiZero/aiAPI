import { afterEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import App from '../src/App.tsx'

const docs = {
  OpenAI: 'https://developers.openai.com/api/reference/overview',
  Anthropic: 'https://platform.claude.com/docs/en/api/overview',
  Gemini: 'https://aistudio.google.com/api-reference',
}

vi.mock('../src/data/pricing.json', () => {
  const checkedAt = '2026-12-18T00:00:00+08:00'
  const models = ['OpenAI', 'Anthropic', 'Gemini'].map((provider) => ({
    id: provider, name: provider, provider, checkedAt, sourceUrl: 'https://example.org/prices',
    inputPricePerMillionUsd: 1, outputPricePerMillionUsd: 2, inputContextTokens: 1000, outputContextTokens: 100,
  }))
  return { default: { updatedAt: checkedAt, issues: [], providerStatus: {}, models, archivedModels: models } }
})

afterEach(() => vi.unstubAllGlobals())

it.each(['/prices', '/archive'])('links each provider to its API reference in %s', (pathname) => {
  vi.stubGlobal('window', { location: { pathname } })
  const html = renderToStaticMarkup(createElement(App))
  const rows = html.match(/<tr>.*?<\/tr>/gs).filter((row) => row.includes('<td'))
  expect(rows).toHaveLength(3)
  for (const [provider, url] of Object.entries(docs)) {
    const row = rows.find((row) => row.includes('>' + provider + '</span>'))
    expect(row).toContain('>' + provider + '</span><a class="api-docs"')
    expect(row).toContain('href="' + url + '" target="_blank" rel="noopener noreferrer"')
    expect(row).toContain('aria-label="' + provider + ' API文档（在新标签页打开）">API文档')
    if (pathname === '/archive') expect(row).toContain('href="https://example.org/prices"')
  }
})
