/**
 * Filters for search by name. They only use what people wrote on their own profile: nothing is
 * guessed from a name or a photo, and someone who did not state a detail is "other", not hidden.
 */
import type { Person } from '@/lib/people-search'

export type Gender = 'she' | 'he' | 'they'
export interface PeopleFilters {
  location: string; work: string; include: string; exclude: string
  gender: Gender | ''; photoOnly: boolean; bioOnly: boolean
}
export const NO_FILTERS: PeopleFilters = { location: '', work: '', include: '', exclude: '', gender: '', photoOnly: false, bioOnly: false }

/** Lower case without accents, so "Malaga" finds "Málaga". */
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Whole words only: "art" must not match "party". */
export function hasWords(text: string, words: string): boolean {
  const w = plain(words).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
  return w !== '' && new RegExp(`(?<![\\p{L}\\p{N}])${w}(?![\\p{L}\\p{N}])`, 'u').test(plain(text))
}

const list = (s: string) => s.split(',').map((w) => w.trim()).filter(Boolean)

const GENDER_WORDS: Record<Gender, string[]> = {
  she: ['she', 'her', 'woman', 'female'],
  he: ['he', 'him', 'man', 'male'],
  they: ['they', 'them', 'non-binary', 'nonbinary', 'enby'],
}

/** The pronouns in a bio, only when written as such ("she/her"). */
export function statedPronouns(bio: string): string {
  return /(?<![\p{L}/])(she|he|they)\s*\/\s*(her|hers|him|his|them|theirs|she|he|they)(?![\p{L}])/iu.exec(bio)?.[0] ?? ''
}

/** 'hidden': ruled out. 'other': does not state what was asked for. Otherwise why it matches. */
export function applyFilters(p: Person, f: PeopleFilters): { group: 'match' | 'other' | 'hidden'; reasons: string[] } {
  const all = [p.name, p.handle, p.bio, p.location, p.work].join('\n')
  if (list(f.exclude).some((w) => hasWords(all, w)) || (f.photoOnly && !p.avatar) || (f.bioOnly && !p.bio)) return { group: 'hidden', reasons: [] }
  const wanted: [string, boolean][] = []
  if (f.location.trim()) wanted.push([`Location: ${f.location.trim()}`, hasWords(`${p.location}\n${p.bio}`, f.location)])
  if (f.work.trim()) wanted.push([`Work or interest: ${f.work.trim()}`, hasWords(`${p.work}\n${p.bio}`, f.work)])
  for (const w of list(f.include)) wanted.push([w, hasWords(all, w)])
  if (f.gender) wanted.push([`States: ${p.gender}`, GENDER_WORDS[f.gender].some((w) => hasWords(p.gender, w))])
  return wanted.every(([, ok]) => ok) ? { group: 'match', reasons: wanted.map(([why]) => why) } : { group: 'other', reasons: [] }
}
