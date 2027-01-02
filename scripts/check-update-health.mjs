import { appendFile, readFile } from 'node:fs/promises'
import { evaluateHealth } from './update-health.mjs'

const catalog = JSON.parse(await readFile(new URL('../src/data/pricing.json', import.meta.url), 'utf8'))
const { lines, warnings, errors } = evaluateHealth(catalog)
const plain = (s) => s.replace(/[\r\n]+/g, ' ')
for (const line of lines) console.log(plain(line))
for (const [level, messages] of [['warning', warnings], ['error', errors]]) {
  for (const message of messages) console.warn('::' + level + '::' + plain(message).replaceAll('%', '%25'))
}
if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = [...lines, ...warnings.map((s) => '⚠ ' + s), ...errors.map((s) => '❌ ' + s)]
  await appendFile(process.env.GITHUB_STEP_SUMMARY, '## API 定价同步\n\n' +
    rows.map((row) => '    ' + plain(row)).join('\n') + '\n')
}
if (errors.length) process.exitCode = 1
