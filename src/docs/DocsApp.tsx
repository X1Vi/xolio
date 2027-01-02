import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { UiIcon } from '../components/UiIcon';
import { useTheme } from '../hooks/useTheme';
import { feedbackUrl } from '../lib/links';
import { APP_VERSION } from '../version';
import {
  DOC_ARTICLES,
  DOC_CATEGORIES,
  estimateReadingMinutes,
  findDoc,
  getAdjacentDocs,
  getCategoryLabel,
  getDocHeadings,
  resolveDoc,
  searchDocs,
} from './content';
import { parseInline, plainInline } from './inline';
import { DOCS_ROOT, docHref, docSlugFromPath } from './routing';
import type { DocBlock, DocCalloutTone } from './types';
import './docs.css';

const HOME_SLUG = resolveDoc(null).slug;

const NAV_GROUPS = DOC_CATEGORIES.map((category) => ({
  category,
  articles: DOC_ARTICLES.filter((article) => article.category === category.id),
})).filter((group) => group.articles.length > 0);

const CALLOUT_LABELS: Record<DocCalloutTone, string> = {
  note: 'Note',
  tip: 'Tip',
  warning: 'Warning',
};

function Inline({ text }: { readonly text: string }): ReactNode {
  return (
    <>
      {parseInline(text).map((token, index) => {
        switch (token.kind) {
          case 'text':
            return <Fragment key={index}>{token.text}</Fragment>;
          case 'bold':
            return <strong key={index}>{token.text}</strong>;
          case 'code':
            return <code key={index}>{token.text}</code>;
          case 'link':
            return token.external ? (
              <a key={index} href={token.href} target="_blank" rel="noopener noreferrer">
                {token.text}
              </a>
            ) : (
              <a key={index} href={token.href}>
                {token.text}
              </a>
            );
        }
      })}
    </>
  );
}

function BlockView({ block }: { readonly block: DocBlock }): ReactNode {
  switch (block.kind) {
    case 'paragraph':
      return (
        <p>
          <Inline text={block.text} />
        </p>
      );
    case 'heading':
      return (
        <h2 id={block.id}>
          <Inline text={block.text} />
          <a
            className="docs-heading-anchor"
            href={`#${block.id}`}
            aria-label={`Link to ${plainInline(block.text)}`}
          >
            #
          </a>
        </h2>
      );
    case 'list': {
      const items = block.items.map((item, index) => (
        <li key={index}>
          <Inline text={item} />
        </li>
      ));
      return block.ordered === true ? (
        <ol className="docs-list">{items}</ol>
      ) : (
        <ul className="docs-list">{items}</ul>
      );
    }
    case 'steps':
      return (
        <ol className="docs-steps">
          {block.items.map((step, index) => (
            <li key={index}>
              <div>
                <strong>
                  <Inline text={step.title} />
                </strong>
                <p>
                  <Inline text={step.text} />
                </p>
              </div>
            </li>
          ))}
        </ol>
      );
    case 'callout':
      return (
        <aside className={`docs-callout docs-callout-${block.tone}`} role="note">
          <span className="docs-callout-label">{CALLOUT_LABELS[block.tone]}</span>
          <div>
            <strong>
              <Inline text={block.title} />
            </strong>
            <p>
              <Inline text={block.text} />
            </p>
          </div>
        </aside>
      );
    case 'table':
      return (
        <div className="docs-table-wrap">
          <table className="docs-table">
            <thead>
              <tr>
                {block.columns.map((column, index) => (
                  <th key={index} scope="col">
                    <Inline text={column} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex}>
                      <Inline text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'shortcuts':
      return (
        <dl className="docs-shortcuts">
          {block.items.map((item) => (
            <div key={item.keys}>
              <dt>
                {item.keys.split(' / ').map((key, index) => (
                  <Fragment key={key}>
                    {index > 0 && <span className="docs-kbd-or">/</span>}
                    <kbd>{key}</kbd>
                  </Fragment>
                ))}
              </dt>
              <dd>{item.label}</dd>
            </div>
          ))}
        </dl>
      );
    case 'code':
      return (
        <div className="docs-code-block">
          {block.label !== undefined && <span className="docs-code-label">{block.label}</span>}
          <pre className="docs-code">
            <code>{block.text}</code>
          </pre>
        </div>
      );
  }
}

function isPlainLeftClick(event: ReactMouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export function DocsApp() {
  const { theme, toggleTheme } = useTheme();
  const [article, setArticle] = useState(() =>
    resolveDoc(docSlugFromPath(window.location.pathname)),
  );
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const trimmedQuery = query.trim();
  const results = useMemo(() => searchDocs(trimmedQuery), [trimmedQuery]);
  const headings = useMemo(() => getDocHeadings(article), [article]);
  const { previous, next } = useMemo(() => getAdjacentDocs(article.slug), [article.slug]);
  const readingMinutes = useMemo(() => estimateReadingMinutes(article), [article]);
  const categoryLabel = getCategoryLabel(article.category);

  const scrollToTop = useCallback(() => {
    mainRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, []);

  const openDoc = useCallback(
    (slug: string) => {
      const target = findDoc(slug);
      if (target === undefined) {
        return;
      }
      const href = docHref(target.slug);
      if (window.location.pathname !== href) {
        window.history.pushState({ doc: target.slug }, '', href);
      }
      setArticle(target);
      setQuery('');
      scrollToTop();
    },
    [scrollToTop],
  );

  useEffect(() => {
    document.title = `${article.title} — Xolio Docs`;
  }, [article.title]);

  // Normalise /docs, /docs/, and unknown guide slugs to a canonical article URL.
  useEffect(() => {
    const expected = docHref(article.slug);
    if (window.location.pathname !== expected) {
      window.history.replaceState({ doc: article.slug }, '', expected);
    }
  }, [article.slug]);

  useEffect(() => {
    const handlePopState = (): void => {
      setArticle(resolveDoc(docSlugFromPath(window.location.pathname)));
      setQuery('');
      scrollToTop();
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [scrollToTop]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleDocLink = (event: ReactMouseEvent<HTMLAnchorElement>, slug: string): void => {
    if (!isPlainLeftClick(event)) {
      return;
    }
    event.preventDefault();
    openDoc(slug);
  };

  // Cross-guide links inside article prose are plain anchors in the content, so
  // delegate clicks at the article level to keep navigation inside the app.
  const handleArticleClick = (event: ReactMouseEvent<HTMLElement>): void => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const anchor = target.closest('a');
    if (anchor === null) {
      return;
    }
    const href = anchor.getAttribute('href');
    if (href === null || href.startsWith('#')) {
      return;
    }
    const url = new URL(href, window.location.href);
    if (url.origin !== window.location.origin) {
      return;
    }
    const slug = docSlugFromPath(url.pathname);
    if (slug !== null && findDoc(slug) !== undefined) {
      event.preventDefault();
      openDoc(slug);
    }
  };

  return (
    <div className="docs-app">
      <header className="docs-topbar">
        <div className="docs-topbar-inner">
          <a
            className="docs-brand"
            href={DOCS_ROOT}
            onClick={(event) => {
              handleDocLink(event, HOME_SLUG);
            }}
          >
            <span className="docs-brand-mark" aria-hidden="true">
              <UiIcon name="docs" size={20} />
            </span>
            <span className="docs-brand-text">
              <span className="docs-eyebrow">Xolio desktop</span>
              <span className="docs-brand-title">Docs</span>
            </span>
            <span className="docs-badge">Desktop guide</span>
          </a>
          <nav className="docs-topbar-actions" aria-label="Xolio shortcuts">
            <button
              type="button"
              className="icon-button"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={toggleTheme}
            >
              <UiIcon name={theme === 'dark' ? 'sun' : 'moon'} />
              <span className="docs-btn-label">{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
            <a href="/lab" className="icon-button docs-top-link">
              <UiIcon name="sparkles" />
              <span className="docs-btn-label">Lab</span>
            </a>
            <a href="/" className="primary-button docs-top-link">
              <UiIcon name="library" />
              <span>Library</span>
            </a>
          </nav>
        </div>
      </header>

      <div className="docs-layout">
        <aside className="docs-sidebar">
          <div className="docs-search">
            <UiIcon name="search" size={15} />
            <input
              ref={searchRef}
              type="search"
              value={query}
              placeholder="Search guides"
              aria-label="Search guides"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  setQuery('');
                } else if (event.key === 'Enter' && results[0] !== undefined) {
                  event.preventDefault();
                  openDoc(results[0].article.slug);
                }
              }}
            />
            {query === '' ? (
              <kbd className="docs-search-kbd" aria-hidden="true">
                /
              </kbd>
            ) : (
              <button
                type="button"
                className="docs-search-clear"
                aria-label="Clear docs search"
                onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
              >
                ×
              </button>
            )}
          </div>

          {trimmedQuery === '' ? (
            <nav className="docs-nav" aria-label="Documentation">
              {NAV_GROUPS.map((group) => (
                <div className="docs-nav-group" key={group.category.id}>
                  <span className="docs-nav-label">{group.category.label}</span>
                  {group.articles.map((item) => (
                    <a
                      key={item.slug}
                      href={docHref(item.slug)}
                      className="docs-nav-link"
                      aria-current={item.slug === article.slug ? 'page' : undefined}
                      onClick={(event) => {
                        handleDocLink(event, item.slug);
                      }}
                    >
                      {item.title}
                    </a>
                  ))}
                </div>
              ))}
            </nav>
          ) : (
            <div className="docs-search-results">
              <span className="docs-search-count" role="status">
                {results.length === 0
                  ? 'No guides found'
                  : `${String(results.length)} ${results.length === 1 ? 'guide' : 'guides'}`}
              </span>
              {results.length === 0 ? (
                <p className="docs-search-empty">Try a shorter or different phrase.</p>
              ) : (
                results.map((result) => (
                  <button
                    key={result.article.slug}
                    type="button"
                    className="docs-result"
                    onClick={() => {
                      openDoc(result.article.slug);
                    }}
                  >
                    <span className="docs-result-title">{result.article.title}</span>
                    <span className="docs-result-meta">
                      {getCategoryLabel(result.article.category)} ·{' '}
                      {estimateReadingMinutes(result.article)} min read
                    </span>
                    <span className="docs-result-snippet">{result.snippet}</span>
                  </button>
                ))
              )}
            </div>
          )}

          <div className="docs-sidebar-foot">
            <span className="docs-sidebar-foot-label">Starter guide</span>
            <p>Written for the Xolio desktop app · v{APP_VERSION}</p>
          </div>
        </aside>

        <main className="docs-main" id="docs-content" ref={mainRef}>
          <article
            key={article.slug}
            className="docs-article"
            aria-labelledby="docs-article-title"
            onClick={handleArticleClick}
          >
            <header className="docs-article-header">
              <div className="docs-breadcrumb">
                <span>Docs</span>
                <UiIcon name="chevron-right" size={12} />
                <span>{categoryLabel}</span>
              </div>
              <h1 id="docs-article-title">{article.title}</h1>
              <p className="docs-lede">{article.summary}</p>
              <div className="docs-meta">
                <span>{readingMinutes} min read</span>
                <span>Updated for v{APP_VERSION}</span>
                <span>
                  {headings.length} {headings.length === 1 ? 'section' : 'sections'}
                </span>
              </div>
            </header>

            <div className="docs-body">
              {article.blocks.map((block, index) => (
                <BlockView
                  key={block.kind === 'heading' ? block.id : `${block.kind}-${String(index)}`}
                  block={block}
                />
              ))}
            </div>

            {(previous !== null || next !== null) && (
              <nav className="docs-pager" aria-label="More guides">
                {previous !== null && (
                  <a
                    className="docs-pager-link"
                    href={docHref(previous.slug)}
                    onClick={(event) => {
                      handleDocLink(event, previous.slug);
                    }}
                  >
                    <span className="docs-pager-label">
                      <UiIcon name="arrow-left" size={13} /> Previous
                    </span>
                    <strong>{previous.title}</strong>
                  </a>
                )}
                {next !== null && (
                  <a
                    className="docs-pager-link docs-pager-next"
                    href={docHref(next.slug)}
                    onClick={(event) => {
                      handleDocLink(event, next.slug);
                    }}
                  >
                    <span className="docs-pager-label">
                      Next <UiIcon name="chevron-right" size={13} />
                    </span>
                    <strong>{next.title}</strong>
                  </a>
                )}
              </nav>
            )}

            <footer className="docs-article-foot">
              <span>Xolio Docs · Desktop guide</span>
              <a href={feedbackUrl()} target="_blank" rel="noopener noreferrer">
                Share feedback ↗
              </a>
            </footer>
          </article>
        </main>

        {headings.length > 0 && (
          <aside className="docs-toc">
            <span className="docs-toc-title">On this page</span>
            <nav className="docs-toc-nav" aria-label="On this page">
              {headings.map((heading) => (
                <a key={heading.id} href={`#${heading.id}`}>
                  <Inline text={heading.text} />
                </a>
              ))}
            </nav>
          </aside>
        )}
      </div>
    </div>
  );
}
