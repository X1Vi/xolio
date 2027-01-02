import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DocsApp } from './DocsApp';

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/docs');
  document.documentElement.removeAttribute('data-theme');
  document.title = 'Xolio';
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('Xolio Docs', () => {
  it('opens the welcome guide and navigates between guides from the sidebar', () => {
    render(<DocsApp />);

    expect(screen.getByRole('heading', { level: 1, name: 'Welcome to Xolio' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/docs/welcome');
    expect(document.title).toBe('Welcome to Xolio — Xolio Docs');

    const sidebar = screen.getByRole('navigation', { name: 'Documentation' });
    fireEvent.click(within(sidebar).getByRole('link', { name: 'AI assistant' }));

    expect(window.location.pathname).toBe('/docs/ai-assistant');
    expect(screen.getByRole('heading', { level: 1, name: 'AI assistant' })).toBeInTheDocument();
    expect(within(sidebar).getByRole('link', { name: 'AI assistant' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(document.title).toBe('AI assistant — Xolio Docs');
  });

  it('deep-links to a guide and normalises unknown guide slugs', () => {
    window.history.replaceState(null, '', '/docs/lab');
    const first = render(<DocsApp />);
    expect(screen.getByRole('heading', { level: 1, name: 'Xolio 2.0 Lab' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/docs/lab');
    first.unmount();

    window.history.replaceState(null, '', '/docs/not-a-real-guide');
    render(<DocsApp />);
    expect(screen.getByRole('heading', { level: 1, name: 'Welcome to Xolio' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/docs/welcome');
  });

  it('navigates when an inline guide link is clicked', () => {
    render(<DocsApp />);
    const article = screen.getByRole('article');
    fireEvent.click(
      within(article).getByRole('link', { name: 'Privacy, storage & troubleshooting' }),
    );

    expect(window.location.pathname).toBe('/docs/privacy');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Privacy, storage & troubleshooting' }),
    ).toBeInTheDocument();
  });

  it('searches guides, opens the first match with Enter, and clears with Escape', () => {
    render(<DocsApp />);
    const search = screen.getByRole('searchbox', { name: 'Search guides' });

    fireEvent.change(search, { target: { value: 'benchmark' } });
    expect(screen.getByRole('status')).toHaveTextContent(/\d+ guides?/);
    expect(screen.queryByRole('navigation', { name: 'Documentation' })).not.toBeInTheDocument();
    const result = screen.getByRole('button', { name: /Xolio 2\.0 Lab/ });
    expect(result).toHaveTextContent(/benchmark/i);

    fireEvent.keyDown(search, { key: 'Enter' });
    expect(window.location.pathname).toBe('/docs/lab');
    expect(screen.getByRole('heading', { level: 1, name: 'Xolio 2.0 Lab' })).toBeInTheDocument();
    expect(search).toHaveValue('');

    fireEvent.change(search, { target: { value: 'zzzz' } });
    expect(screen.getByText('No guides found')).toBeInTheDocument();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toHaveValue('');
    expect(screen.getByRole('navigation', { name: 'Documentation' })).toBeInTheDocument();
  });

  it('focuses search with / and clears it with the clear button', () => {
    render(<DocsApp />);
    const search = screen.getByRole('searchbox', { name: 'Search guides' });

    fireEvent.keyDown(window, { key: '/' });
    expect(search).toHaveFocus();

    fireEvent.change(search, { target: { value: 'vault' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear docs search' }));
    expect(search).toHaveValue('');
    expect(search).toHaveFocus();
  });

  it('shows an on-page table of contents for the current guide', () => {
    window.history.replaceState(null, '', '/docs/reading');
    render(<DocsApp />);

    const toc = screen.getByRole('navigation', { name: 'On this page' });
    const shortcutLink = within(toc).getByRole('link', { name: 'Keyboard shortcuts' });
    expect(shortcutLink).toHaveAttribute('href', '#keyboard-shortcuts');
    expect(document.getElementById('keyboard-shortcuts')).toHaveTextContent('Keyboard shortcuts');
  });

  it('toggles the theme from the docs header', () => {
    render(<DocsApp />);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }));

    expect(document.documentElement.dataset['theme']).toBe('dark');
    expect(window.localStorage.getItem('reader-theme')).toBe('dark');
    expect(screen.getByRole('button', { name: 'Switch to light theme' })).toBeInTheDocument();
  });
});
