/** Credential readiness checks presence locally and never consults model settings. */
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import WebRuntime from '@deepseek-ai/dsh-web'
import * as webApiPlugin from '@deepseek-ai/dsh-web-deepseek-api'

afterEach(() => vi.unstubAllGlobals())

it.each(['search', 'fetch'] as const)('preflights %s without reading the key and resolves it only for dispatch', async (operation) => {
  const ctx = new Context()
  const describe = vi.fn(async () => ({ configured: true }))
  const resolve = vi.fn(async () => ({ value: 'stored-web-key' }))
  const fetch = vi.fn(async () => Response.json(operation === 'search' ? { results: [] } : { content: '# Page' }))
  vi.stubGlobal('fetch', fetch)
  try {
    ctx.provide('credentials', { describe, resolve } as never)
    ctx.provide('llm', new Proxy({}, { get() { throw new Error('web must not read model settings') } }) as never)
    await ctx.plugin(WebRuntime, { searchProvider: 'deepseek-search-api', fetchProvider: 'deepseek-fetch-api' })
    await ctx.plugin(webApiPlugin, { baseURL: 'https://web.test/tools', apiKeyEnv: 'WEB_KEY' })
    expect(await (operation === 'search' ? ctx.web.searchReady('model') : ctx.web.fetchReady('model'))).toBe(true)
    expect(resolve).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(describe).toHaveBeenCalledWith('WEB_KEY')
    await (operation === 'search' ? ctx.web.search({ query: 'q' }) : ctx.web.fetch({ url: 'https://page.test' }))
    expect(resolve).toHaveBeenCalledWith('WEB_KEY')
    const headers: unknown = expect.objectContaining({ authorization: 'Bearer stored-web-key' })
    expect(fetch).toHaveBeenCalledWith(`https://web.test/tools/${operation}`, expect.objectContaining({
      redirect: 'error', headers,
    }))
  } finally { await ctx.fiber.dispose() }
})

it('reports an unreadable credential store as unready and preserves the dispatch failure', async () => {
  const ctx = new Context()
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  try {
    ctx.provide('credentials', {
      describe: async () => { throw new Error('store unavailable') },
      resolve: async () => { throw new Error('store unavailable') },
    } as never)
    await ctx.plugin(WebRuntime, { searchProvider: 'deepseek-search-api' })
    await ctx.plugin(webApiPlugin, {})
    expect(await ctx.web.searchReady()).toBe(false)
    const message: unknown = expect.stringContaining('store unavailable')
    await expect(ctx.web.search({ query: 'q' })).rejects.toMatchObject({ code: 'WEB_PROVIDER_ERROR', message })
    expect(fetch).not.toHaveBeenCalled()
  } finally { await ctx.fiber.dispose() }
})
