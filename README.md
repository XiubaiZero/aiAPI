# AI API Price Assistant

A Chinese-language, static web tool for comparing standard text-token API prices and estimating usage costs for OpenAI, Anthropic, and Gemini models.

## Features

- Three pages: current model price comparison, token usage calculator, and historical model archive.
- Text models discovered from three official provider catalogs, with official source links and per-model checked timestamps.
- Cost estimates in USD and approximate CNY.
- Daily official-source verification workflow scheduled for 00:00 China Standard Time.
- No user account, API key, server, or database is required.

## Tech stack

- [React](https://react.dev) + [TypeScript](https://www.typescriptlang.org) — UI and type-safe application code
- [Vite](https://vite.dev) — dev server and production build
- [lucide-react](https://lucide.dev) — icons
- [Vitest](https://vitest.dev) — unit tests for cost calculation and input validation
- [GitHub Actions](https://github.com/features/actions) — daily official-price verification workflow
- [Vercel](https://vercel.com) — static hosting

## Local development

```bash
npm install
npm run dev
```

Run the checks and production build:

```bash
npm test
npm run build
```

## Pricing and rollback

The daily job reads the official catalogs, Gemini detail pages, the PBoC rate and the public [LiteLLM cost map](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json). No proxy, API credentials or new runtime dependencies are required. Preview a run without changing files with `npm run update-prices -- --dry-run`.

Only complete official records can add models, replace older versions or restore archived rows. Incomplete scans and drops above 20% freeze automatic archiving. Gemini never archives a model solely because it disappeared or a newer version was listed. Other providers retain the two-scan rule for reliable disappearances. Check `pendingModels` for incomplete official records and unconfirmed LiteLLM candidates. The latter never influence archival or availability.

The sync resolves each active model by provider and native ID. The adapter strips only the matching provider prefix. Reviewed aliases can be added to `scripts/sync-config.mjs`. Conflicting duplicates are quarantined. Only base text input/output rates for direct openai, anthropic and gemini channels qualify. Each USD/token price is multiplied by one million. Limits are compared for diagnostics only. A backup pair must be positive, agree with any parsed official half and stay within 50% of the last complete official rates. No compounding across failures.

`src/data/pricing.json` contains the display prices, field provenance for partial rows, and the last complete official prices during outages. Legacy rows default to official. `checkedAt` represents full official verification. `fallbackAt` and `sync.fetchedAt` are fetch times, not upstream release dates. `sourceVersion` is the SHA-256 of the downloaded JSON. The next successful official scan clears transient fields. Archive rows always use the last complete official snapshot. Git history retains prior versions.

## Daily job and controls

The workflow runs at 16:00 UTC (00:00 China time). Leave `LITELLM_MODE` unset for automatic rollout. Three passing scheduled observations on distinct Beijing dates enable fallback on the following run. A failed scheduled observation resets the count. Manual runs do not advance it. Each observation requires a successful rate check, complete official scans, and unique matching prices for every active model. Limit differences, conflicts unrelated to active models and LiteLLM-only candidates remain visible without blocking promotion.

Set the repository Actions variable `LITELLM_MODE` or the local environment variable to pin a mode. An explicit mode resets automatic progress.

| Value | Behavior |
| --- | --- |
| `off` | Skip LiteLLM and restore official prices on the next sync. |
| `observe` | Compare sources without using backup prices or advancing promotion. |
| `fallback` | Use validated backup rates for missing official prices, then historical official rates. |

To roll back, set `off` and run the daily workflow or wait for its next scheduled execution. The calculator reads the published catalog and needs no separate switch.

Validation rejects corrupt or duplicate records before writing. Tests and the production build must pass before the data commit. The final health check writes the Actions summary, including coverage, differences, pending IDs and fallback reasons. Outages warn while valid rows remain available. A provider with no full active-catalog verification for 72 hours fails the health check after safe updates are committed. PBoC errors retain the previous exchange rate.

## Known limitations

- GitHub Actions scheduled jobs may start later than the configured minute. The UI displays the actual successful verification time.
- Providers can restructure their documentation or introduce a price tier not represented by this calculator. Such models remain pending until the parser can verify a standard text price and token limits; previously verified models and other providers continue updating. If the PBoC source is unavailable, the CNY estimate retains its last verified rate.
- Estimates include only standard text input and output token pricing. Cache reads/writes, Batch, priority/fast tiers, long-context tiers, tools, images, audio, taxes, and negotiated enterprise prices are excluded.
- CNY values use a reference exchange rate and are not a billing quote.

## Deployment

Import this directory into Vercel, select the Vite preset, and use `npm run build` with `dist` as the output directory. `vercel.json` preserves the `/prices` and `/calculator` client-side routes on direct visits. Connect the Vercel project to the GitHub repository so each verified daily data commit redeploys the site.
