/** Real Loader composition for shared API-key Search/Fetch settings; only HTTP is stubbed. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import WebRuntime from '@deepseek-ai/dsh-web'
import * as webApiPlugin from '@deepseek-ai/dsh-web-deepseek-api'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.unstubAllGlobals()
})

const MODULES = new Map<string, unknown>([
  ['@deepseek-ai/dsh-web', WebRuntime],
  ['@deepseek-ai/dsh-web-deepseek-api', webApiPlugin],
])

/** One dispatched Search or Fetch API request. */
interface Sent {
  endpoint: string
  authorization: string | null
  token: string | null
}

/**
 * Boot the composition with a fixed launch environment and a stubbed network.
 * @param web - web-deepseek-api config.
 * @param environment - launch-environment variables.
 * @returns the booted root context and the Search and Fetch API requests sent so far.
 */
async function bootComposition(web: Record<string, unknown>, environment: Record<string, string>) {
  // The providers and model listings dispatch to a string endpoint.
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url.endsWith('/models')) return Response.json({ object: 'list', data: [] })
    return Response.json(url.endsWith('/search') ? { results: [] } : { content: '# Page' })
  })
  vi.stubGlobal('fetch', fetchMock)
  const root = await mkdtemp(join(tmpdir(), 'dsh-web-deepseek-api-composition-'))
  cleanups.push(async () => { await rm(root, { recursive: true, force: true }) })
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = root
  cleanups.push(async () => {
    if (previousHome === undefined) Reflect.deleteProperty(process.env, 'DSH_HOME')
    else process.env.DSH_HOME = previousHome
  })
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, JSON.stringify([
    { id: 'web', name: '@deepseek-ai/dsh-web', config: { searchProvider: 'deepseek-search-api', fetchProvider: 'deepseek-fetch-api' } },
    { id: 'web-deepseek-api', name: '@deepseek-ai/dsh-web-deepseek-api', config: web },
  ]))
  const ctx: Context = await boot('web-deepseek-api-composition', configPath, [], (host) => {
    const modules: ModuleLoaderV2 = {
      version: 'v2', loadCache: new Map(),
      async import(specifier) {
        if (!MODULES.has(specifier)) throw new Error(`Unexpected fixture module ${specifier}`)
        return MODULES.get(specifier)
      },
      register(): never { throw new Error('Unexpected module hook registration') },
      getOrCreateModuleJob(): never { throw new Error('Unexpected module job creation') },
      resolveSync(): never { throw new Error('Unexpected synchronous module resolution') },
      load(): never { throw new Error('Unexpected module load') },
    }
    host.loader.internal = modules
    host.provide('launchEnvironment', createLaunchEnvironmentSnapshot([{ source: 'process', values: environment }]))
  })
  cleanups.push(async () => { await ctx.fiber.dispose() })
  const sent = (): Sent[] => fetchMock.mock.calls.flatMap(([endpoint, init]) => {
    if (!endpoint.includes('/v1/tools/')) return []
    const headers = new Headers(init?.headers)
    return [{ endpoint, authorization: headers.get('authorization'), token: headers.get('x-dsh-auth-token') }]
  })
  return { ctx, sent }
}

/** The active loader entry with `id`. */
function entry(ctx: Context, id: string) {
  const found = [...ctx.loader.entries()].find(row => row.options.id === id)
  if (found?.fiber === undefined) throw new Error(`expected loader entry ${id}`)
  return found.fiber
}

describe('API-key Search and Fetch composition', () => {
  it('uses the configured shared endpoint and key without consulting model routes', async () => {
    const { ctx, sent } = await bootComposition({ baseURL: 'https://custom.deepseek.test/v1/tools', apiKeyEnv: 'WEB_KEY' }, {
      WEB_KEY: 'web-key', DEEPSEEK_BASE_URL: 'https://model.deepseek.test/anthropic',
    })
    expect(await ctx.web.searchReady('custom-model')).toBe(true)
    expect(await ctx.web.fetchReady('custom-model')).toBe(true)
    await ctx.web.search({ query: 'q' })
    await ctx.web.fetch({ url: 'https://page.test' })
    expect(sent()).toEqual([
      { endpoint: 'https://custom.deepseek.test/v1/tools/search', authorization: 'Bearer web-key', token: null },
      { endpoint: 'https://custom.deepseek.test/v1/tools/fetch', authorization: 'Bearer web-key', token: null },
    ])
    await entry(ctx, 'web-deepseek-api').dispose()
    expect(ctx.web.listProviders()).toEqual({ search: [], fetch: [] })
  })

  it('keeps both capabilities unready until the API key is configured', async () => {
    const { ctx, sent } = await bootComposition({}, {})
    expect(await ctx.web.searchReady('any-model')).toBe(false)
    expect(await ctx.web.fetchReady('any-model')).toBe(false)
    await expect(ctx.web.search({ query: 'q' })).rejects.toMatchObject({ code: 'WEB_PROVIDER_CREDENTIAL_MISSING' })
    expect(sent()).toEqual([])
  })
})
