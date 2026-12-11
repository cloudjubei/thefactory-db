export const PROJECT_CHAT_KEY_PREFIXES = ['/projects/', 'projects/'] as const

export const PROJECT_CHAT_KEY_ARRAY_FIELDS = [
  'chatKeys',
  'pendingChatKeys',
  'settlingChatKeys',
] as const

export const PROJECT_RENAME_CANDIDATE_FIELDS = [
  'chatKey',
  'scope',
  'chatContext',
  ...PROJECT_CHAT_KEY_ARRAY_FIELDS,
] as const
