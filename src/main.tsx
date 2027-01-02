/* eslint-disable react-refresh/only-export-components -- Vite entry module is not a hot-reload boundary. */
import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { isDocsPath } from './docs/routing';
import './styles.css';

const LabApp = lazy(() => import('./lab/LabApp').then((module) => ({ default: module.LabApp })));
const DocsApp = lazy(() => import('./docs/DocsApp').then((module) => ({ default: module.DocsApp })));

const container = document.getElementById('root');
if (container === null) {
  throw new Error('Root element not found');
}

const path = window.location.pathname;
const isLabRoute = path === '/lab' || path.startsWith('/lab/');
const root = createRoot(container);

if (isDocsPath(path)) {
  document.title = 'Xolio Docs — Desktop guide';
  root.render(
    <Suspense
      fallback={
        <div
          style={{
            minHeight: '100dvh',
            display: 'grid',
            placeItems: 'center',
            background: '#121316',
            color: '#9a9aa4',
            fontFamily: 'system-ui, sans-serif',
          }}
        >
          Loading Xolio Docs…
        </div>
      }
    >
      <DocsApp />
    </Suspense>,
  );
} else if (isLabRoute) {
  document.title = 'Xolio Lab — Context engines, agents & Desktop chats';
  root.render(
    <Suspense
      fallback={
        <div
          style={{
            minHeight: '100dvh',
            display: 'grid',
            placeItems: 'center',
            background: '#121316',
            color: '#9a9aa4',
            fontFamily: 'system-ui, sans-serif',
          }}
        >
          Loading Xolio Lab…
        </div>
      }
    >
      <LabApp readerHref="/" readerLabel="Back to library" />
    </Suspense>,
  );
} else {
  root.render(<App />);
}
