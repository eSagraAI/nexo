import type { CustomEmoji } from '@nexo/shared'
import { createContext, useContext, useMemo } from 'react'

export const EMPTY_EMOJIS: CustomEmoji[] = []

const CustomEmojiContext = createContext<CustomEmoji[]>(EMPTY_EMOJIS)

export const EmojiProvider = CustomEmojiContext.Provider

export function useCustomEmojis(): CustomEmoji[] {
  return useContext(CustomEmojiContext)
}

export function useCustomEmojiMap(): Map<string, CustomEmoji> {
  const emojis = useCustomEmojis()
  return useMemo(() => new Map(emojis.map((emoji) => [emoji.name, emoji])), [emojis])
}
