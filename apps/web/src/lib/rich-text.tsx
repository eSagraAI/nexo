import { Fragment, type ReactNode, useMemo } from 'react'
import { useCustomEmojiMap } from './emoji-context'
import { normalizeText } from './format'
import { splitCodeBlocks, tokenizeInline } from './rich'

interface RichTextProps {
  content: string
  mentionNames?: string[]
}

export function RichText({ content, mentionNames = [] }: RichTextProps) {
  const mentionSet = useMemo(
    () => new Set(mentionNames.map((name) => normalizeText(name))),
    [mentionNames],
  )
  const customEmojis = useCustomEmojiMap()

  const nodes: ReactNode[] = []
  splitCodeBlocks(content).forEach((segment, segmentIndex) => {
    if (segment.type === 'code') {
      nodes.push(
        // biome-ignore lint/suspicious/noArrayIndexKey: los segmentos se generan en orden y no se reordenan
        <pre className="code-block" key={`code-${segmentIndex}`}>
          <code>{segment.value.replace(/\n$/, '')}</code>
        </pre>,
      )
      return
    }
    const lines = segment.value.split('\n')
    lines.forEach((line, lineIndex) => {
      // biome-ignore lint/suspicious/noArrayIndexKey: las líneas se generan en orden y no se reordenan
      if (lineIndex > 0) nodes.push(<br key={`br-${segmentIndex}-${lineIndex}`} />)
      tokenizeInline(line).forEach((token, tokenIndex) => {
        const key = `${segmentIndex}-${lineIndex}-${tokenIndex}`
        switch (token.type) {
          case 'bold':
            nodes.push(<strong key={key}>{token.value}</strong>)
            break
          case 'italic':
            nodes.push(<em key={key}>{token.value}</em>)
            break
          case 'code':
            nodes.push(
              <code className="inline-code" key={key}>
                {token.value}
              </code>,
            )
            break
          case 'link':
            nodes.push(
              <a href={token.value} key={key} target="_blank" rel="noreferrer noopener">
                {token.value}
              </a>,
            )
            break
          case 'mention': {
            const isKnown = mentionSet.has(normalizeText(token.value.slice(1)))
            nodes.push(
              isKnown ? (
                <span className="mention" key={key}>
                  {token.value}
                </span>
              ) : (
                <Fragment key={key}>{token.value}</Fragment>
              ),
            )
            break
          }
          case 'emoji': {
            const custom = customEmojis.get(token.value)
            nodes.push(
              custom ? (
                <img
                  className="custom-emoji"
                  key={key}
                  src={custom.url}
                  alt={`:${token.value}:`}
                  title={`:${token.value}:`}
                  loading="lazy"
                  draggable={false}
                />
              ) : (
                <Fragment key={key}>{`:${token.value}:`}</Fragment>
              ),
            )
            break
          }
          default:
            nodes.push(<Fragment key={key}>{token.value}</Fragment>)
        }
      })
    })
  })

  return <>{nodes}</>
}
