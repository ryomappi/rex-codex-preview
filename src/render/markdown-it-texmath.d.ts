declare module 'markdown-it-texmath' {
  import type { MarkdownIt } from 'markdown-it'
  import type katex from 'katex'
  import type { KatexOptions } from 'katex'

  export default function texmath(
    md: MarkdownIt,
    options: {
      engine: typeof katex
      delimiters: string[]
      katexOptions: KatexOptions
    },
  ): void
}
