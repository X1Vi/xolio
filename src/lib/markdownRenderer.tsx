import 'katex/dist/katex.min.css';
import 'katex/dist/contrib/mhchem.mjs';
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import Markdown, { type Components, type Options } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { AiChart } from './AiChart';
import { FormulaExplainer } from './FormulaExplainer';
import { MermaidDiagram } from './MermaidDiagram';
import { getOrCreateMarkdown } from './markdownCache';
import { normalizeMathDelimiters } from './mathDelimiters';

const REMARK_PLUGINS: NonNullable<Options['remarkPlugins']> = [remarkGfm, remarkMath];
const REHYPE_PLUGINS: NonNullable<Options['rehypePlugins']> = [
  [rehypeKatex, { trust: false, maxExpand: 1000 }],
];

const MERMAID_CLASS = /(?:^|\s)language-mermaid(?:\s|$)/;
const CHART_CLASS = /(?:^|\s)language-chart(?:\s|$)/;
const FORMULA_CLASS = /(?:^|\s)language-formula(?:\s|$)/;

function nodeText(node: ReactNode): string {
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) {
    const items: readonly ReactNode[] = node;
    return items.map((item) => nodeText(item)).join('');
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return nodeText(node.props.children);
  }
  return '';
}

function isCodeBlock(
  node: ReactNode,
  languageClass: RegExp,
): node is ReactElement<{
  className?: string;
  children?: ReactNode;
}> {
  if (!isValidElement<{ className?: string; children?: ReactNode }>(node)) return false;
  const className = node.props.className;
  return typeof className === 'string' && languageClass.test(className);
}

const COMPONENTS: Components = {
  img: ({ alt }) => <span className="ai-hint">[Image: {alt ?? 'external image blocked'}]</span>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
  pre: ({ children }) => {
    const codeNode = Children.toArray(children).find((child) => isValidElement(child));
    if (isCodeBlock(codeNode, MERMAID_CLASS)) {
      const code = nodeText(codeNode.props.children).replace(/\n$/, '');
      return <MermaidDiagram code={code} />;
    }
    if (isCodeBlock(codeNode, CHART_CLASS)) {
      const code = nodeText(codeNode.props.children).replace(/\n$/, '');
      return <AiChart code={code} />;
    }
    if (isCodeBlock(codeNode, FORMULA_CLASS)) {
      const code = nodeText(codeNode.props.children).replace(/\n$/, '');
      return <FormulaExplainer code={code} />;
    }
    return <pre>{children}</pre>;
  },
};

export function renderMarkdownElement(source: string): ReactElement {
  return Markdown({
    skipHtml: true,
    remarkPlugins: REMARK_PLUGINS,
    rehypePlugins: REHYPE_PLUGINS,
    components: COMPONENTS,
    children: source,
  });
}

export function renderMarkdown(text: string): ReactElement {
  return getOrCreateMarkdown(text, () => renderMarkdownElement(normalizeMathDelimiters(text)));
}

export function warmMarkdown(text: string): void {
  renderMarkdown(text);
}
