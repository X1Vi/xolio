import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MermaidConfig } from 'mermaid';
import { MarkdownText } from '../components/MarkdownText';
import { MermaidDiagram } from './MermaidDiagram';

interface RenderResultLike {
  readonly svg: string;
  readonly bindFunctions?: (element: Element) => void;
}

const mermaidMock = vi.hoisted(() => ({
  initialize: vi.fn<(config: MermaidConfig) => void>(),
  render: vi.fn<(id: string, text: string) => Promise<RenderResultLike>>(),
}));

vi.mock('mermaid', () => ({ default: mermaidMock }));

const DIAGRAM = 'flowchart LR\n  A[Start] --> B[Done]';

function renderSvg(svg = '<svg data-testid="rendered-diagram" viewBox="0 0 10 10"></svg>'): void {
  mermaidMock.render.mockResolvedValue({
    svg,
    bindFunctions: vi.fn<(element: Element) => void>(),
  });
}

beforeEach(() => {
  mermaidMock.initialize.mockReset();
  mermaidMock.render.mockReset();
  document.documentElement.dataset['theme'] = 'dark';
  renderSvg();
});

afterEach(() => {
  delete document.documentElement.dataset['theme'];
  Reflect.deleteProperty(navigator, 'clipboard');
});

describe('MermaidDiagram', () => {
  it('renders a fenced diagram with terminal chrome and a strict, themed config', async () => {
    const { container } = render(<MermaidDiagram code={DIAGRAM} />);
    expect(container.querySelector('.mermaid-terminal')?.getAttribute('data-phase')).toBe(
      'loading',
    );
    expect(container.textContent).toContain('rendering diagram');

    expect(await screen.findByTestId('rendered-diagram')).toBeInTheDocument();
    const figure = container.querySelector('.mermaid-terminal');
    expect(figure?.getAttribute('data-kind')).toBe('flowchart');
    expect(figure?.getAttribute('data-phase')).toBe('ready');
    expect(figure?.textContent).toContain('mermaid');
    expect(figure?.textContent).toContain('flowchart');

    expect(mermaidMock.initialize).toHaveBeenCalledTimes(1);
    const config = mermaidMock.initialize.mock.calls[0]?.[0];
    expect(config).toMatchObject({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: 'base',
      darkMode: true,
    });
    const variables = config?.themeVariables as Record<string, unknown> | undefined;
    expect(variables?.['darkMode']).toBe(true);
    expect(typeof variables?.['primaryColor']).toBe('string');
    expect(mermaidMock.render).toHaveBeenCalledWith(expect.stringContaining('xolio-mermaid-'), DIAGRAM);
  });

  it('renders mermaid fences through MarkdownText while leaving normal code blocks alone', async () => {
    const source = [
      'Before',
      '',
      '```mermaid',
      DIAGRAM,
      '```',
      '',
      '```ts',
      'const answer = 42;',
      '```',
    ].join('\n');
    const { container } = render(<MarkdownText text={source} />);

    expect(await screen.findByTestId('rendered-diagram')).toBeInTheDocument();
    expect(container.querySelector('.mermaid-terminal')).not.toBeNull();
    expect(container.querySelector('pre code.language-mermaid')).toBeNull();
    expect(container.querySelector('pre code.language-ts')?.textContent).toContain(
      'const answer = 42;',
    );
  });

  it('lets the reader inspect the source and copy it', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const { container } = render(<MermaidDiagram code={DIAGRAM} />);
    await screen.findByTestId('rendered-diagram');

    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(container.querySelector('.mermaid-terminal-source')?.textContent).toBe(DIAGRAM);
    expect(screen.queryByTestId('rendered-diagram')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Diagram' }));
    expect(await screen.findByTestId('rendered-diagram')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(DIAGRAM);
    });
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('falls back to the source with a calm error banner and retries', async () => {
    mermaidMock.render.mockRejectedValueOnce(new Error('Parse error on line 2: bad syntax'));
    const { container } = render(<MermaidDiagram code={DIAGRAM} />);

    expect(await screen.findByText('Parse error on line 2: bad syntax')).toBeInTheDocument();
    expect(container.querySelector('.mermaid-terminal-error')).not.toBeNull();
    expect(container.querySelector('.mermaid-terminal-source')?.textContent).toBe(DIAGRAM);
    expect(screen.queryByTestId('rendered-diagram')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('rendered-diagram')).toBeInTheDocument();
    expect(container.querySelector('.mermaid-terminal-error')).toBeNull();
  });

  it('re-renders with the theme when the document theme changes', async () => {
    render(<MermaidDiagram code={DIAGRAM} />);
    await screen.findByTestId('rendered-diagram');
    const initialCalls = mermaidMock.render.mock.calls.length;
    document.documentElement.dataset['theme'] = 'light';

    await waitFor(() => {
      expect(mermaidMock.render.mock.calls.length).toBeGreaterThan(initialCalls);
    });
    const lastConfig = mermaidMock.initialize.mock.calls.at(-1)?.[0];
    expect(lastConfig?.darkMode).toBe(false);
  });
});
