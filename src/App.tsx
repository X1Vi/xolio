import { useCallback, useEffect, useState } from 'react';
import { FolderBrowser } from './components/FolderBrowser';
import { FreeBooksPanel } from './components/FreeBooksPanel';
import { Library } from './components/Library';
import { ReaderShell } from './components/ReaderShell';
import { useTheme } from './hooks/useTheme';
import { loadBook, type Book } from './lib/books';
import { deleteLibraryEntry, getAllLibraryEntries, putLibraryEntry } from './lib/db';
import { canPickFiles, createId, pickBookHandle, type LibraryEntry } from './lib/library';
import { createCopyEntry, createHandleEntry, openEntry, saveNewEntry, type NewLibraryEntry } from './lib/libraryOps';
import { filesFromLaunch } from './lib/launch';
import { removeMarks } from './lib/marks';
import {
  clearLastBookId,
  clearReadingPosition,
  loadLastBookId,
  saveLastBookId,
} from './lib/positions';

interface ActiveBook {
  readonly entryId: string;
  readonly book: Book;
}

function describeError(cause: unknown): string {
  return cause instanceof Error ? cause.message : 'Something went wrong.';
}

export function App() {
  const [entries, setEntries] = useState<readonly LibraryEntry[] | null>(null);
  const [active, setActive] = useState<ActiveBook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [freeBooksOpen, setFreeBooksOpen] = useState(false);
  const [folderOpen, setFolderOpen] = useState(false);
  const { theme, toggleTheme } = useTheme();

  const refresh = useCallback(async () => {
    try {
      setEntries(await getAllLibraryEntries());
    } catch (cause) {
      setError(describeError(cause));
    }
  }, []);

  const openBook = useCallback((entryId: string, book: Book) => {
    setActive({ entryId, book });
    setError(null);
    saveLastBookId(entryId);
  }, []);

  const openFromLibrary = useCallback(
    async (entry: LibraryEntry) => {
      setBusy(true);
      setError(null);
      try {
        const book = await openEntry(entry);
        await putLibraryEntry({ ...entry, lastOpenedAt: Date.now() });
        await refresh();
        openBook(entry.id, book);
      } catch (cause) {
        setError(describeError(cause));
      } finally {
        setBusy(false);
      }
    },
    [openBook, refresh],
  );

  useEffect(() => {
    let cancelled = false;
    getAllLibraryEntries()
      .then((loaded) => {
        if (cancelled) {
          return;
        }
        setEntries(loaded);
        const lastBookId = loadLastBookId();
        if (lastBookId === null) {
          return;
        }
        const lastEntry = loaded.find((entry) => entry.id === lastBookId);
        if (lastEntry === undefined) {
          return;
        }
        void openFromLibrary(lastEntry);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(describeError(cause));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [openFromLibrary]);

  const addFromFile = useCallback(
    async (file: File) => {
      setBusy(true);
      setError(null);
      try {
        const book = await loadBook(file);
        const created = createCopyEntry(file, book);
        await saveNewEntry(created);
        await refresh();
        openBook(created.entry.id, book);
      } catch (cause) {
        setError(describeError(cause));
      } finally {
        setBusy(false);
      }
    },
    [openBook, refresh],
  );

  useEffect(() => {
    const queue = window.launchQueue;
    if (queue === undefined) {
      return;
    }
    queue.setConsumer((params) => {
      void (async () => {
        for (const file of await filesFromLaunch(params)) {
          await addFromFile(file);
        }
      })();
    });
  }, [addFromFile]);

  const openScannedFile = useCallback(
    async (file: File) => {
      setError(null);
      try {
        const book = await loadBook(file);
        openBook(createId(), book);
      } catch (cause) {
        setError(describeError(cause));
        throw cause instanceof Error ? cause : new Error('Could not open this file.');
      }
    },
    [openBook],
  );

  const addViaPicker = useCallback(async () => {
    setError(null);
    try {
      const handle = await pickBookHandle();
      if (handle === null) {
        return;
      }
      setBusy(true);
      const file = await handle.getFile();
      const book = await loadBook(file);
      let created: NewLibraryEntry = { entry: createHandleEntry(handle, book, file.size) };
      try {
        await saveNewEntry(created);
      } catch {
        created = createCopyEntry(file, book);
        await saveNewEntry(created);
      }
      await refresh();
      openBook(created.entry.id, book);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }, [openBook, refresh]);

  const removeFromLibrary = useCallback(
    (entry: LibraryEntry) => {
      if (!window.confirm(`Remove "${entry.name}" from the library?`)) {
        return;
      }
      void (async () => {
        try {
          await deleteLibraryEntry(entry.id);
          removeMarks(entry.id);
          clearReadingPosition(entry.id);
          if (loadLastBookId() === entry.id) {
            clearLastBookId();
          }
          await refresh();
        } catch (cause) {
          setError(describeError(cause));
        }
      })();
    },
    [refresh],
  );

  const toggleFavorite = useCallback(
    (entry: LibraryEntry) => {
      void (async () => {
        setBusy(true);
        setError(null);
        try {
          await putLibraryEntry({ ...entry, favorite: !entry.favorite });
          await refresh();
        } catch (cause) {
          setError(describeError(cause));
        } finally {
          setBusy(false);
        }
      })();
    },
    [refresh],
  );

  if (active === null) {
    if (freeBooksOpen) {
      return (
        <FreeBooksPanel
          onImport={(file) => {
            setFreeBooksOpen(false);
            void addFromFile(file);
          }}
          onClose={() => {
            setFreeBooksOpen(false);
          }}
        />
      );
    }

    if (folderOpen) {
      return (
        <FolderBrowser
          onOpen={openScannedFile}
          onClose={() => {
            setFolderOpen(false);
            setError(null);
          }}
        />
      );
    }

    return (
      <Library
        entries={entries}
        busy={busy}
        error={error}
        canPick={canPickFiles()}
        onAddFile={(file) => {
          void addFromFile(file);
        }}
        onAddViaPicker={() => {
          void addViaPicker();
        }}
        onOpen={(entry) => {
          void openFromLibrary(entry);
        }}
        onDelete={removeFromLibrary}
        onToggleFavorite={toggleFavorite}
        onShowFreeBooks={() => {
          setFreeBooksOpen(true);
        }}
        onBrowseFolder={() => {
          setFolderOpen(true);
        }}
      />
    );
  }

  return (
    <ReaderShell
      key={active.entryId}
      entryId={active.entryId}
      book={active.book}
      theme={theme}
      error={error}
      onToggleTheme={toggleTheme}
      onClose={() => {
        setActive(null);
        setError(null);
      }}
      onOpenFile={(file) => {
        void addFromFile(file);
      }}
    />
  );
}
