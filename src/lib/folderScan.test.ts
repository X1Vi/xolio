import { describe, expect, it } from 'vitest';
import {
  buildPathTree,
  readScannedFile,
  scanFileList,
  type ScannedBrowserFile,
} from './folderScan';

function relativeFile(relative: string): File {
  const name = relative.split('/').pop() ?? relative;
  const file = new File(['data'], name);
  Object.defineProperty(file, 'webkitRelativePath', { value: relative });
  return file;
}

function browserFile(path: string, name: string): ScannedBrowserFile {
  return {
    source: 'browser',
    path,
    name,
    format: name.endsWith('.md') ? 'markdown' : 'pdf',
    size: 10,
    file: new File(['data'], name),
  };
}

describe('scanFileList', () => {
  it('keeps supported formats and strips the root folder from paths', () => {
    const scan = scanFileList([
      relativeFile('Library/notes/one.pdf'),
      relativeFile('Library/readme.txt'),
      relativeFile('Library/two.md'),
    ]);

    expect(scan.rootName).toBe('Library');
    expect(scan.files.map((file) => file.path)).toEqual(['notes/one.pdf', 'two.md']);
    expect(scan.files.map((file) => file.format)).toEqual(['pdf', 'markdown']);
  });

  it('produces an empty tree when no files are supported', () => {
    const scan = scanFileList([relativeFile('Library/cover.jpg')]);
    expect(scan.files).toHaveLength(0);
    expect(scan.tree).toEqual({
      name: 'Library',
      kind: 'directory',
      path: '',
    });
  });
});

describe('buildPathTree', () => {
  it('nests files by their directory segments', () => {
    const tree = buildPathTree('Root', [
      browserFile('fiction/dune.pdf', 'dune.pdf'),
      browserFile('science/math/algebra.md', 'algebra.md'),
    ]);

    const directories = tree.children ?? [];
    expect(directories.map((node) => node.name)).toEqual(['fiction', 'science']);

    const [fiction, science] = directories;
    expect(fiction?.kind).toBe('directory');
    expect(fiction?.children?.[0]).toMatchObject({
      name: 'dune.pdf',
      kind: 'file',
      path: 'fiction/dune.pdf',
      format: 'pdf',
    });

    const math = science?.children?.[0];
    expect(math?.name).toBe('math');
    expect(math?.children?.[0]).toMatchObject({
      name: 'algebra.md',
      path: 'science/math/algebra.md',
      format: 'markdown',
    });
  });

  it('keeps the tree JSON-serializable', () => {
    const tree = buildPathTree('Root', [browserFile('a/b.pdf', 'b.pdf')]);
    expect(JSON.parse(JSON.stringify(tree))).toEqual(tree);
  });
});

describe('readScannedFile', () => {
  it('returns the underlying file for browser-scanned entries', async () => {
    const scanned = browserFile('a/b.pdf', 'b.pdf');
    await expect(readScannedFile(scanned)).resolves.toBe(scanned.file);
  });
});
