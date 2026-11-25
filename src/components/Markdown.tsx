import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { useMemo, useState, type ReactNode } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { copyText, downloadFile } from '../lib/format';

const EXTENSIONS: Record<string, string> = {
  ts: 'ts', typescript: 'ts', tsx: 'tsx', js: 'js', javascript: 'js', jsx: 'jsx',
  python: 'py', py: 'py', bash: 'sh', sh: 'sh', shell: 'sh', json: 'json',
  html: 'html', css: 'css', sql: 'sql', rust: 'rs', go: 'go', java: 'java',
  c: 'c', cpp: 'cpp', cs: 'cs', yaml: 'yml', yml: 'yml', md: 'md', markup: 'html',
};

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const child = Array.isArray(children) ? children[0] : children;
  const props = (child as { props?: { className?: string; children?: ReactNode } } | null)?.props;
  const className = props?.className ?? '';
  const raw = String(props?.children ?? '').replace(/\n$/, '');
  const language = /language-([\w-]+)/.exec(className)?.[1] ?? 'text';
  const lines = useMemo(() => raw.split('\n').length, [raw]);

  const copy = async () => {
    if (await copyText(raw)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <div className="group/code relative my-3 overflow-hidden rounded-lg border border-cyan/15 bg-[#040c18]">
      <div className="flex items-center justify-between border-b border-cyan/10 bg-cyan/[0.03] px-3 py-1.5">
        <span className="font-tech text-[10px] uppercase tracking-[0.18em] text-muted">
          {language} <span className="text-muted/40">· {lines} lines</span>
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={copy}
            className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[10.5px] text-muted transition hover:bg-cyan/10 hover:text-cyan"
            aria-label="Copy code"
          >
            {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy'}
          </button>
          <button
            type="button"
            onClick={() => downloadFile(`edith-snippet.${EXTENSIONS[language] ?? 'txt'}`, `${raw}\n`)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[10.5px] text-muted transition hover:bg-cyan/10 hover:text-cyan"
            aria-label="Download code"
          >
            <Download size={12} /> Save
          </button>
        </div>
      </div>
      <pre className="!my-0 !rounded-none !border-0 !bg-transparent">
        {children}
      </pre>
    </div>
  );
}

export function Markdown({ content, className = '' }: { content: string; className?: string }) {
  return (
    <div className={`md ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={{
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          code: ({ className: codeClass, children, ...props }) => (
            <code className={codeClass} {...props}>
              {children}
            </code>
          ),
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow">
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto rounded-lg border border-cyan/10">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
