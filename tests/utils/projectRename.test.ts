import { describe, it, expect } from 'vitest'

import { renameProjectChatKey, renameProjectInContent } from '../../src/utils/projectRename'

const FROM = 'old_proj'
const TO = 'new-proj'

describe('renameProjectChatKey', () => {
  it.each([
    [`/projects/${FROM}`, `/projects/${TO}`],
    [`/projects/${FROM}/stories/s/agents/r`, `/projects/${TO}/stories/s/agents/r`],
    [`projects/${FROM}`, `projects/${TO}`],
    [`projects/${FROM}/x`, `projects/${TO}/x`],
    [`/projects/${FROM}/`, `/projects/${TO}/`],
  ])('moves %s to %s', (key, expected) => {
    expect(renameProjectChatKey(key, FROM, TO)).toBe(expected)
  })

  it.each([
    `/projects/${FROM}x`,
    `/projects/${FROM}x/y`,
    `x/projects/${FROM}/y`,
    `/groups/g/projects/${FROM}`,
    `/projects/${TO}`,
    `/projects/`,
    'all',
    '',
    FROM,
  ])('leaves %s alone', (key) => {
    expect(renameProjectChatKey(key, FROM, TO)).toBe(key)
  })
})

describe('renameProjectInContent', () => {
  it('rewrites a scalar chatKey and a scope equal to the id', () => {
    expect(
      renameProjectInContent({ chatKey: `projects/${FROM}/x`, scope: FROM, usd: 2 }, FROM, TO),
    ).toEqual({ content: { chatKey: `projects/${TO}/x`, scope: TO, usd: 2 }, rewritten: 2 })
  })

  it('maps every string element of the three ledger key arrays and keeps their order', () => {
    const content = {
      chatKeys: ['all', `/projects/${FROM}`, `/projects/${FROM}x`, `/projects/${FROM}/stories/s`],
      pendingChatKeys: [`/projects/${FROM}/stories/s`, 7, null, { k: `/projects/${FROM}` }],
      settlingChatKeys: [],
      usd: 1,
    }
    expect(renameProjectInContent(content, FROM, TO)).toEqual({
      content: {
        chatKeys: ['all', `/projects/${TO}`, `/projects/${FROM}x`, `/projects/${TO}/stories/s`],
        pendingChatKeys: [`/projects/${TO}/stories/s`, 7, null, { k: `/projects/${FROM}` }],
        settlingChatKeys: [],
        usd: 1,
      },
      rewritten: 3,
    })
  })

  it('rewrites the ledger chatContext chatKey and projectId, leaving its other fields', () => {
    const content = {
      chatContext: { chatKey: `/projects/${FROM}/agents/a`, projectId: FROM, storyId: FROM },
      settlingChatKeys: [`/projects/${FROM}/agents/a`],
    }
    expect(renameProjectInContent(content, FROM, TO)).toEqual({
      content: {
        chatContext: { chatKey: `/projects/${TO}/agents/a`, projectId: TO, storyId: FROM },
        settlingChatKeys: [`/projects/${TO}/agents/a`],
      },
      rewritten: 3,
    })
  })

  it('does not mutate its input', () => {
    const content = { chatKeys: [`/projects/${FROM}`], chatContext: { projectId: FROM } }
    const copy = structuredClone(content)
    renameProjectInContent(content, FROM, TO)
    expect(content).toEqual(copy)
  })

  it.each([
    ['no project fields', { title: 'story', body: `/projects/${FROM}` }],
    ['lookalikes', { chatKey: `/projects/${FROM}x/`, scope: `${FROM}x`, chatKeys: ['all'] }],
    ['non-string values', { chatKey: { path: `/projects/${FROM}` }, scope: 7, chatKeys: 'x' }],
    ['a nested scope', { nested: { scope: FROM, chatKey: `/projects/${FROM}` } }],
    ['a non-object chatContext', { chatContext: `/projects/${FROM}` }],
    ['a null chatContext', { chatContext: null, pendingChatKeys: null }],
    ['an array chatContext', { chatContext: [FROM] }],
    ['keys already under the new id', { chatKey: `/projects/${TO}`, scope: TO }],
  ])('returns null for %s', (_name, content) => {
    expect(renameProjectInContent(content, FROM, TO)).toBeNull()
  })

  it.each([null, 'text', 3, [`/projects/${FROM}`]])(
    'returns null for non-object content %j',
    (c) => {
      expect(renameProjectInContent(c, FROM, TO)).toBeNull()
    },
  )
})
