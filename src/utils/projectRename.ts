import {
  PROJECT_CHAT_KEY_ARRAY_FIELDS,
  PROJECT_CHAT_KEY_PREFIXES,
} from './projectRenameConstants.js'
import type { ProjectContentRename } from './projectRenameTypes.js'

type JsonObject = Record<string, unknown>

function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Moves a `/projects/<fromId>[/…]` chat key (leading slash optional) to `toId`; any other value is returned as is. */
export function renameProjectChatKey(key: string, fromId: string, toId: string): string {
  for (const prefix of PROJECT_CHAT_KEY_PREFIXES) {
    const root = prefix + fromId
    if (key === root || key.startsWith(root + '/')) return prefix + toId + key.slice(root.length)
  }
  return key
}

/**
 * Rewrites the project references an entity's content holds at its top level: `chatKey`, `scope` equal
 * to `fromId`, every string in `chatKeys`/`pendingChatKeys`/`settlingChatKeys`, and `chatContext.chatKey`
 * and `chatContext.projectId`. Returns null when nothing changes; the input is never mutated.
 */
export function renameProjectInContent(
  content: unknown,
  fromId: string,
  toId: string,
): ProjectContentRename | null {
  if (!isJsonObject(content)) return null
  let rewritten = 0
  const key = (value: unknown) => {
    if (typeof value !== 'string') return value
    const next = renameProjectChatKey(value, fromId, toId)
    if (next !== value) rewritten++
    return next
  }
  const id = (value: unknown) => {
    if (value !== fromId) return value
    rewritten++
    return toId
  }

  const next: JsonObject = { ...content }
  if ('chatKey' in content) next.chatKey = key(content.chatKey)
  if ('scope' in content) next.scope = id(content.scope)
  for (const field of PROJECT_CHAT_KEY_ARRAY_FIELDS) {
    const list = content[field]
    if (Array.isArray(list)) next[field] = list.map(key)
  }
  const chatContext = content.chatContext
  if (isJsonObject(chatContext)) {
    const nextContext: JsonObject = { ...chatContext }
    if ('chatKey' in chatContext) nextContext.chatKey = key(chatContext.chatKey)
    if ('projectId' in chatContext) nextContext.projectId = id(chatContext.projectId)
    next.chatContext = nextContext
  }
  return rewritten > 0 ? { content: next, rewritten } : null
}
