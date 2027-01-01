import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { SEARCH_SITES, SITE_GROUPS } from '@/lib/search-sites'

it('offers only sites that maigret can check by username, each once', () => {
  const { sites } = JSON.parse(readFileSync('maigret/maigret/resources/data.json', 'utf8')) as {
    sites: Record<string, { disabled?: boolean; type?: string }>
  }
  const unusable = [...SEARCH_SITES].filter((s) => !sites[s] || sites[s].disabled || (sites[s].type ?? 'username') !== 'username')
  expect(unusable).toEqual([])
  expect(SEARCH_SITES.size).toBe(SITE_GROUPS.flatMap((g) => g.sites).length)
})
