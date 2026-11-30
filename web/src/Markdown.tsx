import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import styles from './Chat.module.css';

/** Claude's text and a stage's output as markdown: headings, bold, lists, inline code, code blocks, and GitHub's
 *  tables, strikethrough and task lists (remark-gfm).
 *  Raw HTML in the text is never rendered (`skipHtml`); unsafe link targets (`javascript:`) are emptied by
 *  react-markdown; links open in a new tab. An image is shown as a link: text Claude was steered into writing
 *  must not load a URL by itself (it could carry what Claude read). */
export function Markdown({ text }: { text: string }) {
  return (
    <div className={styles.md} data-markdown>
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
          img: ({ src, alt }) => {
            const href = typeof src === 'string' ? src : undefined;
            return <a href={href} target="_blank" rel="noreferrer">{alt || href}</a>;
          },
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
