import { useEffect, useMemo, useRef, useState } from 'react';
import type { BookFormat } from '../lib/books';
import {
  canScanDirectories,
  pickDirectory,
  readScannedFile,
  scanDirectory,
  scanFileList,
  type FolderScan,
  type ScannedFile,
} from '../lib/folderScan';
import { UiIcon } from './UiIcon';

type FolderView = 'grid' | 'list';
type FolderFormatFilter = 'all' | BookFormat;
type FolderSort = 'path' | 'name' | 'size';

const VIEW_STORAGE_KEY = 'reader-folder-view';
const SORT_STORAGE_KEY = 'reader-folder-sort';
const FORMAT_STORAGE_KEY = 'reader-folder-format';

const SORT_OPTIONS: readonly { readonly value: FolderSort; readonly label: string }[] = [
  { value: 'path', label: 'Path A–Z' },
  { value: 'name', label: 'Name A–Z' },
  { value: 'size', label: 'Largest first' },
];

const FORMAT_OPTIONS: readonly { readonly value: FolderFormatFilter; readonly label: string }[] = [
  { value: 'all', label: 'All formats' },
  { value: 'pdf', label: 'PDF' },
  { value: 'epub', label: 'EPUB' },
  { value: 'markdown', label: 'Markdown' },
];

function loadView(): FolderView {
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

function loadSort(): FolderSort {
  try {
    const stored = window.localStorage.getItem(SORT_STORAGE_KEY);
    if (stored === 'name' || stored === 'size') {
      return stored;
    }
  } catch {
    // storage can be unavailable; fall through to the default order
  }
  return 'path';
}

function loadFormat(): FolderFormatFilter {
  try {
    const stored = window.localStorage.getItem(FORMAT_STORAGE_KEY);
    if (stored === 'pdf' || stored === 'epub' || stored === 'markdown') {
      return stored;
    }
  } catch {
    // storage can be unavailable; fall through to all formats
  }
  return 'all';
}

function compareFiles(sort: FolderSort): (a: ScannedFile, b: ScannedFile) => number {
  if (sort === 'name') {
    return (a, b) => a.name.localeCompare(b.name);
  }
  if (sort === 'size') {
    return (a, b) => b.size - a.size;
  }
  return (a, b) => a.path.localeCompare(b.path);
}

function formatBytes(size: number): string {
  if (size < 1024) {
    return `${String(size)} B`;
  }
  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(0)} KB`;
  }
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function directoryOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '.' : path.slice(0, index);
}

function describeError(cause: unknown): string {
  return cause instanceof Error ? cause.message : 'Something went wrong.';
}

interface FolderBrowserProps {
  readonly onOpen: (file: File) => Promise<void>;
  readonly onClose: () => void;
}

export function FolderBrowser({ onOpen, onClose }: FolderBrowserProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<FolderView>(loadView);
  const [sort, setSort] = useState<FolderSort>(loadSort);
  const [format, setFormat] = useState<FolderFormatFilter>(loadFormat);
  const [query, setQuery] = useState('');
  const [scan, setScan] = useState<FolderScan | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [openingPath, setOpeningPath] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [showPaths, setShowPaths] = useState(false);

  useEffect(() => {
    inputRef.current?.setAttribute('webkitdirectory', '');
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, view);
    } catch {
      // storage can be unavailable; the view still works for this session
    }
  }, [view]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SORT_STORAGE_KEY, sort);
    } catch {
      // storage can be unavailable; the sort still works for this session
    }
  }, [sort]);

  useEffect(() => {
    try {
      window.localStorage.setItem(FORMAT_STORAGE_KEY, format);
    } catch {
      // storage can be unavailable; the filter still works for this session
    }
  }, [format]);

  const scanFolder = (): void => {
    void (async () => {
      setScanError(null);
      setOpenError(null);
      if (!canScanDirectories()) {
        inputRef.current?.click();
        return;
      }
      setScanning(true);
      try {
        const directory = await pickDirectory();
        if (directory === null) {
          return;
        }
        const result = await scanDirectory(directory);
        setScan(result);
        setShowPaths(false);
      } catch (cause) {
        setScanError(describeError(cause));
      } finally {
        setScanning(false);
      }
    })();
  };

  const onFilesPicked = (fileList: FileList | null): void => {
    if (fileList === null) {
      return;
    }
    const files = Array.from(fileList);
    if (files.length === 0) {
      return;
    }
    setScanError(null);
    setOpenError(null);
    setScan(scanFileList(files));
    setShowPaths(false);
  };

  const visibleFiles = useMemo(() => {
    if (scan === null) {
      return [];
    }
    const term = query.trim().toLowerCase();
    const matching = scan.files.filter((file) => {
      if (format !== 'all' && file.format !== format) {
        return false;
      }
      if (term !== '' && !file.path.toLowerCase().includes(term)) {
        return false;
      }
      return true;
    });
    return [...matching].sort(compareFiles(sort));
  }, [scan, format, query, sort]);

  const open = (file: ScannedFile): void => {
    void (async () => {
      setOpeningPath(file.path);
      setOpenError(null);
      try {
        await onOpen(await readScannedFile(file));
      } catch (cause) {
        setOpenError(describeError(cause));
      } finally {
        setOpeningPath(null);
      }
    })();
  };

  const filtersActive = query.trim() !== '' || format !== 'all';

  return (
    <main className="library folder-browser">
      <header className="library-header">
        <div className="library-brand">
          <span className="brand-mark" aria-hidden="true"><UiIcon name="folder" size={22} /></span>
          <div>
            <div className="library-title-row">
              <h1 className="landing-title">Folder scan</h1>
            </div>
            <p>{scan === null ? 'Read-only view of a folder on this device' : `Scanning ${scan.rootName}`}</p>
          </div>
        </div>
        <div className="library-actions">
          {scanning && <span className="library-busy">Scanning…</span>}
          <div className="view-toggle" role="group" aria-label="Folder layout">
            <button
              type="button"
              className="icon-button"
              aria-pressed={view === 'grid'}
              onClick={() => {
                setView('grid');
              }}
            >
              <UiIcon name="grid" /><span className="control-label">Grid</span>
            </button>
            <button
              type="button"
              className="icon-button"
              aria-pressed={view === 'list'}
              onClick={() => {
                setView('list');
              }}
            >
              <UiIcon name="list" /><span className="control-label">List</span>
            </button>
          </div>
          <button type="button" className="primary-button" onClick={scanFolder} disabled={scanning}>
            <UiIcon name="folder" /> {scan === null ? 'Scan folder' : 'Scan another'}
          </button>
          <button type="button" className="icon-button" onClick={onClose}>
            <UiIcon name="arrow-left" /> Library
          </button>
        </div>
      </header>

      {scan !== null && (
        <div className="library-tools">
          <label className="library-search-wrap">
            <UiIcon name="search" />
            <span className="visually-hidden">Search scanned files</span>
            <input
              className="library-search"
              type="search"
              value={query}
              placeholder="Search by path"
              aria-label="Search scanned files"
              onChange={(event) => {
                setQuery(event.target.value);
              }}
            />
          </label>
          <label className="library-field">
            <span>Format</span>
            <select
              value={format}
              aria-label="Filter scanned files by format"
              onChange={(event) => {
                setFormat(event.target.value as FolderFormatFilter);
              }}
            >
              {FORMAT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="library-field">
            <span>Sort</span>
            <select
              value={sort}
              aria-label="Sort scanned files"
              onChange={(event) => {
                setSort(event.target.value as FolderSort);
              }}
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="icon-button"
            aria-pressed={showPaths}
            onClick={() => {
              setShowPaths((current) => !current);
            }}
          >
            <UiIcon name="list" /> Paths
          </button>
        </div>
      )}

      {scanError !== null && <p className="landing-error">{scanError}</p>}
      {openError !== null && <p className="landing-error">{openError}</p>}

      {scan !== null && (
        <div className="library-section-heading">
          <div>
            <span className="section-eyebrow">Directory</span>
            <h2>{scan.rootName}</h2>
          </div>
          <span className="library-count">
            {visibleFiles.length} {visibleFiles.length === 1 ? 'file' : 'files'}
          </span>
        </div>
      )}

      {scan === null ? (
        <div className="library-empty">
          <span className="empty-illustration" aria-hidden="true"><UiIcon name="folder" size={34} /></span>
          <h2>Scan a folder</h2>
          <p>
            Pick a folder and Xolio lists every PDF, EPUB, and Markdown file inside it — including
            nested subfolders. Nothing is imported, moved, or changed.
          </p>
          <button type="button" className="primary-button" onClick={scanFolder} disabled={scanning}>
            <UiIcon name="folder" /> Scan folder
          </button>
        </div>
      ) : visibleFiles.length === 0 ? (
        <div className="library-empty">
          {filtersActive ? (
            <>
              <p>No files match this view.</p>
              <button
                type="button"
                className="icon-button"
                onClick={() => {
                  setQuery('');
                  setFormat('all');
                }}
              >
                Clear search and filters
              </button>
            </>
          ) : (
            <p>No PDF, EPUB, or Markdown files found in this folder.</p>
          )}
        </div>
      ) : (
        <ul className={view === 'grid' ? 'library-list library-grid' : 'library-list'} data-view={view}>
          {visibleFiles.map((file) => (
            <li key={file.path} className="library-item">
              <div className="library-item-main">
                <div className={`book-cover book-cover-${file.format}`} aria-hidden="true">
                  <span className="book-cover-mark">{file.name.slice(0, 1).toUpperCase()}</span>
                  <span className={`format-badge format-${file.format}`}>{file.format.toUpperCase()}</span>
                </div>
                <div className="library-item-text">
                  <span className="library-item-name" title={file.path}>
                    {file.name}
                  </span>
                  <span className="library-item-meta folder-path" title={file.path}>
                    {directoryOf(file.path)}
                  </span>
                  <span className="library-item-meta">{formatBytes(file.size)}</span>
                </div>
              </div>
              <div className="library-item-actions">
                <button
                  type="button"
                  className="icon-button"
                  disabled={openingPath !== null}
                  onClick={() => {
                    open(file);
                  }}
                >
                  {openingPath === file.path ? 'Opening…' : 'Open'}{' '}
                  <span aria-hidden="true">→</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {showPaths && scan !== null && (
        <section className="folder-paths" aria-label="Scanned paths">
          <div className="library-section-heading">
            <div>
              <span className="section-eyebrow">Directory</span>
              <h2>Paths</h2>
            </div>
            <span className="library-count">{scan.files.length} paths</span>
          </div>
          <pre className="folder-json">{JSON.stringify(scan.tree, null, 2)}</pre>
        </section>
      )}

      <input
        ref={inputRef}
        className="visually-hidden"
        type="file"
        multiple
        accept=".pdf,.epub,.md,.markdown,.mdown"
        onChange={(event) => {
          onFilesPicked(event.target.files);
          event.target.value = '';
        }}
      />
    </main>
  );
}
