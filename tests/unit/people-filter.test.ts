import { describe, expect, it } from 'vitest'
import { applyFilters, hasWords, NO_FILTERS, statedPronouns, type PeopleFilters } from '@/lib/people-filter'

const ann = { name: 'Ann Lee', handle: '@ann', bio: 'Chef in Málaga. Loves football', avatar: 'https://x/a.png', url: 'https://x', location: '', work: '', gender: 'she/her' }
const run = (f: Partial<PeopleFilters>, p = {}) => applyFilters({ ...ann, ...p }, { ...NO_FILTERS, ...f })

describe('applyFilters', () => {
  it('matches everyone without filters', () => expect(run({})).toEqual({ group: 'match', reasons: [] }))
  it('matches stated details and says why', () => {
    expect(run({ location: 'malaga', work: 'chef', include: 'football', gender: 'she' })).toEqual({
      group: 'match', reasons: ['Location: malaga', 'Work or interest: chef', 'football', 'States: she/her'],
    })
  })
  it('keeps people who do not state a detail as other results', () => {
    expect(run({ gender: 'she' }, { gender: '' }).group).toBe('other')
    expect(run({ gender: 'he' }).group).toBe('other')
    expect(run({ location: 'Oslo' }).group).toBe('other')
    expect(run({ include: 'football, tennis' }).group).toBe('other')
  })
  it('hides excluded words and profiles without photo or bio', () => {
    expect(run({ exclude: 'bot, chef' }).group).toBe('hidden')
    expect(run({ photoOnly: true }, { avatar: null }).group).toBe('hidden')
    expect(run({ bioOnly: true }, { bio: '' }).group).toBe('hidden')
  })
})

it('matches whole words, any script, and special characters', () => {
  expect(hasWords('party', 'art')).toBe(false)
  expect(hasWords('female', 'male')).toBe(false)
  expect(hasWords('I write C++ (daily)', 'c++')).toBe(true)
  expect(hasWords('مصمم في لاهور', 'لاهور')).toBe(true)
  expect(hasWords('x', ' ')).toBe(false)
})

it('reads pronouns only when written as pronouns', () => {
  expect(statedPronouns('Dev. She/Her. Oslo')).toBe('She/Her')
  expect(statedPronouns('she said he likes her')).toBe('')
})
