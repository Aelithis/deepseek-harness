/** API-key Search and Fetch providers with independent capability selection and shared endpoint settings. */
import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import { assertUsableApiKey } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-web'
import { DeepSeekFetchApiProvider } from './fetch.ts'
import {
  DEEPSEEK_DEFAULT_COUNT, DEEPSEEK_SEARCH_REQUESTS_PER_SECOND, DEEPSEEK_WEB_API_BASE_URL, DeepSeekSearchApiProvider,
} from './search.ts'
import { isDeepSeekWebAuthReady, type DeepSeekWebAuth, type DeepSeekWebGuidance } from './transport.ts'

export { DEEPSEEK_FETCH_API_PROVIDER_ID, DeepSeekFetchApiProvider } from './fetch.ts'
export type { DeepSeekFetchApiOptions } from './fetch.ts'
export {
  DEEPSEEK_DEFAULT_COUNT, DEEPSEEK_SEARCH_API_PROVIDER_ID, DEEPSEEK_SEARCH_REQUESTS_PER_SECOND, DEEPSEEK_WEB_API_BASE_URL,
  DeepSeekSearchApiProvider, mapSearchResponse,
} from './search.ts'
export type { DeepSeekSearchApiOptions } from './search.ts'

export const name = 'web-deepseek-api'
export const inject = ['web']

/** Shared API-key settings, read once for each operation. */
export interface Config {
  /** Literal key; a credential reference is preferred. */
  apiKey: Volatile<string | undefined>
  /** Credential reference used by both capabilities. */
  apiKeyEnv: Volatile<string>
  /** API root, including its path prefix; `/search` and `/fetch` are appended. */
  baseURL: Volatile<string>
  /** Maximum results per search. */
  count: Volatile<number>
  /** Maximum Search requests started by this provider per second. */
  searchRequestsPerSecond: Volatile<number>
}

export const Config = z.object({
  apiKey: z.string().role('secret').volatile(),
  apiKeyEnv: z.string().role('credential-ref').default('DEEPSEEK_API_KEY').volatile(),
  baseURL: z.string().default(DEEPSEEK_WEB_API_BASE_URL).volatile(),
  count: z.number().step(1).min(1).max(50).default(DEEPSEEK_DEFAULT_COUNT).volatile(),
  searchRequestsPerSecond: z.number().step(1).min(1).default(DEEPSEEK_SEARCH_REQUESTS_PER_SECOND).volatile(),
})

/** Register direct Search and Fetch without reading model routes or Session messages. */
export function apply(ctx: Context, config: Config): void {
  const auth = (): DeepSeekWebAuth => {
    const ref = credentialRef(config.apiKeyEnv.get())
    const literal = config.apiKey.get()
    return {
      sources: [{ kind: 'api-key', baseURL: config.baseURL.get(), key: literal || {
        ref,
        configured: async () => {
          const credentials = ctx.get('credentials')
          return credentials === undefined
            ? (launchEnvironmentOf(ctx).get(ref)?.value.length ?? 0) > 0
            : (await credentials.describe(ref)).configured
        },
        resolve: async () => {
          const credentials = ctx.get('credentials')
          const value = credentials === undefined ? launchEnvironmentOf(ctx).get(ref)?.value : (await credentials.resolve(ref))?.value
          return value === undefined || value.length === 0 ? undefined : assertUsableApiKey(value, name, ref)
        },
      } }],
      missingCredentialMessage: `DeepSeek web access has no API key for ${JSON.stringify(ref)}; configure that credential or set web-deepseek-api.apiKeyEnv.`,
    }
  }
  const guidance = (subject: DeepSeekWebGuidance['subject']): DeepSeekWebGuidance => ({
    subject, plugin: name, custom: true, baseURLField: 'baseURL', apiKeyEnvField: 'apiKeyEnv',
  })
  const search = new DeepSeekSearchApiProvider(() => ({
    auth: auth(), guidance: guidance('Search'), count: config.count.get(), requestsPerSecond: config.searchRequestsPerSecond.get(),
  }))
  ctx.web.registerSearchProvider({
    id: search.id, description: search.description, available: () => search.available(),
    ready: () => isDeepSeekWebAuthReady(auth(), '/search'), search: (request, signal) => search.search(request, signal),
  })
  const fetch = new DeepSeekFetchApiProvider(() => ({ auth: auth(), guidance: guidance('Fetch') }))
  ctx.web.registerFetchProvider({
    id: fetch.id, description: fetch.description, available: () => fetch.available(),
    ready: () => isDeepSeekWebAuthReady(auth(), '/fetch'), fetch: (request, signal) => fetch.fetch(request, signal),
  })
}
