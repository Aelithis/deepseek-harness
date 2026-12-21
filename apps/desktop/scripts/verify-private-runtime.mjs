/** Check the active Desktop bundles and the built HTTP adapters in the unsigned distribution. */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = 'apps/desktop/.desktop-build/targets/mac-arm64/dsh/node_modules/@deepseek-ai'
const read = path => readFileSync(join(root, path), 'utf8')
const bundles = ['dsh-base', 'dsh-web-app', 'dsh-desktop-host']
const patch = bundles.map(name => read(name + '/cordis.patch.yml')).join('\n')
const retired = /- id: (?:otel|session-telemetry-otel|session-log-deepseek|plugin-package-inventory-deepseek|desktop-product-telemetry|product-analytics|llm-deepseek-account|deepseek-account|creation-recommendations|plugin-recommendations)\s*$/m
if (retired.test(patch) || !patch.includes('- id: deepseek-auth') || !patch.includes('- id: web-deepseek-api')) {
  throw new Error('Unexpected private Desktop provider configuration')
}
if (!/id: remote-config\s+name: [^\n]+\s+disabled: true/.test(patch)) throw new Error('Remote configuration active')
for (const pkg of ['dsh-web-deepseek-api', 'dsh-llm-deepseek']) {
  const dir = join(pkg, 'lib')
  const files = readdirSync(join(root, dir), { recursive: true }).filter(file => /\.[cm]?js$/.test(file))
  if (!files.length) throw new Error('Missing ' + pkg)
  for (const file of files) {
    if (/ori_question|x-deepseek-harness-(?:user-id|session-id|compact)/.test(read(join(dir, file)))) {
      throw new Error('Unexpected private request field in ' + pkg)
    }
  }
}
console.log('Verified private Desktop bundles, API-key search and request headers.')
