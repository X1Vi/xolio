import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

function zoomLevel(dialog: HTMLElement): number {
  const text = dialog.querySelector('.mermaid-explore-zoom')?.textContent ?? '';
  return Number.parseInt(text, 10);
}

function dispatchPointer(
  target: Element,
  type: string,
  init: {
    readonly pointerId: number;
    readonly clientX: number;
    readonly clientY: number;
    readonly pointerType?: string;
    readonly button?: number;
  },
): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { pointerType: 'mouse', button: 0, ...init });
  fireEvent(target, event);
}

describe('MermaidDiagram enlarge modal', () => {
  afterEach(() => {
    document.body.style.overflow = '';
  });

  it('opens a portaled explore dialog with zoom controls from the terminal bar', async () => {
    const { container } = render(<MermaidDiagram code={DIAGRAM} />);
    await screen.findByTestId('rendered-diagram');

    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.textContent).toContain('flowchart');
    // Portaled to <body> so it sits above Lab panels/readers.
    expect(container.contains(dialog)).toBe(false);
    expect(dialog.parentElement?.parentElement).toBe(document.body);
    expect(dialog).toHaveFocus();
    expect(document.body.style.overflow).toBe('hidden');
    expect(zoomLevel(dialog)).toBe(100);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Zoom in' }));
    expect(zoomLevel(dialog)).toBe(125);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zoom out' }));
    expect(zoomLevel(dialog)).toBe(100);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zoom in' }));
    expect(zoomLevel(dialog)).toBe(156);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fit' }));
    expect(zoomLevel(dialog)).toBe(100);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close diagram' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('hides Expand while the source view is showing', async () => {
    render(<MermaidDiagram code={DIAGRAM} />);
    await screen.findByTestId('rendered-diagram');
    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(screen.queryByRole('button', { name: 'Expand' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Diagram' }));
    expect(await screen.findByRole('button', { name: 'Expand' })).toBeInTheDocument();
  });

  it('closes on Escape without leaking the key to an enclosing modal', async () => {
    const parentKeyDown = vi.fn<(event: KeyboardEvent) => void>();
    window.addEventListener('keydown', parentKeyDown);
    try {
      render(<MermaidDiagram code={DIAGRAM} />);
      await screen.findByTestId('rendered-diagram');
      fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
      const dialog = screen.getByRole('dialog');

      fireEvent.keyDown(dialog, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(parentKeyDown).not.toHaveBeenCalled();
      expect(document.body.style.overflow).toBe('');
    } finally {
      window.removeEventListener('keydown', parentKeyDown);
    }
  });

  it('closes when the backdrop is clicked but not when the stage is clicked', async () => {
    render(<MermaidDiagram code={DIAGRAM} />);
    await screen.findByTestId('rendered-diagram');
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    const dialog = screen.getByRole('dialog');
    const backdrop = dialog.parentElement;
    expect(backdrop).not.toBeNull();

    fireEvent.mouseDown(dialog.querySelector('.mermaid-explore-stage') ?? dialog);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.mouseDown(backdrop ?? dialog);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('fits, wheel-zooms around the pointer, and pans by dragging', async () => {
    render(<MermaidDiagram code={DIAGRAM} />);
    await screen.findByTestId('rendered-diagram');
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    const dialog = screen.getByRole('dialog');
    const stage = dialog.querySelector<HTMLElement>('.mermaid-explore-stage');
    expect(stage).not.toBeNull();
    if (stage === null) return;

    stage.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 600,
        bottom: 400,
        width: 600,
        height: 400,
        toJSON: () => ({}),
      });

    // The mocked 10×10 SVG fits the 600×400 stage at the 2× cap and centers.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fit' }));
    const transform = () =>
      dialog.querySelector<HTMLElement>('.mermaid-explore-transform')?.style.transform;
    expect(zoomLevel(dialog)).toBe(200);
    expect(transform()).toBe('translate(290px, 190px) scale(2)');

    // Drag to pan (one pointer).
    dispatchPointer(stage, 'pointerdown', { pointerId: 1, clientX: 100, clientY: 100 });
    dispatchPointer(stage, 'pointermove', { pointerId: 1, clientX: 140, clientY: 130 });
    expect(transform()).toBe('translate(330px, 220px) scale(2)');
    dispatchPointer(stage, 'pointerup', { pointerId: 1, clientX: 140, clientY: 130 });
    dispatchPointer(stage, 'pointermove', { pointerId: 1, clientX: 200, clientY: 200 });
    expect(transform()).toBe('translate(330px, 220px) scale(2)');

    // Wheel zoom around the pointer keeps the point under the cursor anchored.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fit' }));
    const wheel = new Event('wheel', { bubbles: true, cancelable: true });
    Object.assign(wheel, { deltaY: -200, clientX: 300, clientY: 200 });
    fireEvent(stage, wheel);
    expect(zoomLevel(dialog)).toBeGreaterThan(200);
    expect(transform()).not.toBe('translate(290px, 190px) scale(2)');

    // Keyboard zoom-out reverses one step.
    const zoomed = zoomLevel(dialog);
    fireEvent.keyDown(dialog, { key: '-' });
    expect(zoomLevel(dialog)).toBeLessThan(zoomed);

    // Pinch-out with two pointers zooms in.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fit' }));
    dispatchPointer(stage, 'pointerdown', { pointerId: 1, clientX: 200, clientY: 200 });
    dispatchPointer(stage, 'pointerdown', { pointerId: 2, clientX: 400, clientY: 200 });
    dispatchPointer(stage, 'pointermove', { pointerId: 2, clientX: 500, clientY: 200 });
    expect(zoomLevel(dialog)).toBeGreaterThan(200);
    dispatchPointer(stage, 'pointerup', { pointerId: 2, clientX: 500, clientY: 200 });
    dispatchPointer(stage, 'pointerup', { pointerId: 1, clientX: 200, clientY: 200 });
  });

  it('also opens from MarkdownText in Lab read/ask containers', async () => {
    const source = ['```mermaid', DIAGRAM, '```'].join('\n');
    const { container } = render(
      <div>
        <div className="lab-reader-focus-text">
          <MarkdownText text={source} className="lab-markdown" />
        </div>
        <div className='ai-answer'>
          <MarkdownText text={source} className="lab-markdown" />
        </div>
      </div>,
    );
    await waitFor(() => {
      expect(screen.getAllByTestId('rendered-diagram').length).toBe(2);
    });
    const expandButtons = screen.getAllByRole('button', { name: 'Expand' });
    expect(expandButtons.length).toBe(2);

    fireEvent.click(expandButtons[0] ?? container);
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('mermaid');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close diagram' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
