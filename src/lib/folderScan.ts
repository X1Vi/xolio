import { detectFormat, type BookFormat } from './books';
import { readHandle } from './library';

export interface ScannedHandleFile {
  readonly source: 'handle';
  readonly path: string;
  readonly name: string;
  readonly format: BookFormat;
  readonly size: number;
  readonly handle: FileSystemFileHandle;
}

export interface ScannedBrowserFile {
  readonly source: 'browser';
  readonly path: string;
  readonly name: string;
  readonly format: BookFormat;
  readonly size: number;
  readonly file: File;
}

export type ScannedFile = ScannedHandleFile | ScannedBrowserFile;

export interface DirectoryNode {
  readonly name: string;
  readonly kind: 'directory' | 'file';
  readonly path: string;
  readonly format?: BookFormat;
  readonly size?: number;
  readonly children?: readonly DirectoryNode[];
}

export interface FolderScan {
  readonly rootName: string;
  readonly files: readonly ScannedFile[];
  readonly tree: DirectoryNode;
}

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: {
    readonly mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemDirectoryHandle>;
}

export function canScanDirectories(): boolean {
  return typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function';
}

export async function pickDirectory(): Promise<FileSystemDirectoryHandle | null> {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (typeof picker !== 'function') {
    return null;
  }
  try {
    return await picker({ mode: 'read' });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') {
      return null;
    }
    throw cause;
  }
}

function joinPath(prefix: string, name: string): string {
  return prefix === '' ? name : `${prefix}/${name}`;
}

async function walkDirectory(
  directory: FileSystemDirectoryHandle,
  prefix: string,
  out: ScannedFile[],
): Promise<void> {
  for await (const entry of directory.values()) {
    const path = joinPath(prefix, entry.name);
    if (entry.kind === 'directory') {
      await walkDirectory(entry, path, out);
      continue;
    }
    const format = detectFormat(entry.name);
    if (format === null) {
      continue;
    }
    const file = await entry.getFile();
    out.push({
      source: 'handle',
      path,
      name: entry.name,
      format,
      size: file.size,
      handle: entry,
    });
  }
}

function sortByPath(files: ScannedFile[]): ScannedFile[] {
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

export async function scanDirectory(directory: FileSystemDirectoryHandle): Promise<FolderScan> {
  const files: ScannedFile[] = [];
  await walkDirectory(directory, '', files);
  sortByPath(files);
  return { rootName: directory.name, files, tree: buildPathTree(directory.name, files) };
}

export function scanFileList(fileList: readonly File[]): FolderScan {
  const files: ScannedFile[] = [];
  let rootName = '';
  for (const file of fileList) {
    const relative = file.webkitRelativePath === '' ? file.name : file.webkitRelativePath;
    const segments = relative.split('/').filter((segment) => segment !== '');
    if (rootName === '' && segments.length > 1) {
      rootName = segments[0] ?? '';
    }
    const path = segments.length > 1 ? segments.slice(1).join('/') : (segments[0] ?? file.name);
    const format = detectFormat(file.name);
    if (format === null) {
      continue;
    }
    files.push({ source: 'browser', path, name: file.name, format, size: file.size, file });
  }
  sortByPath(files);
  const resolvedRoot = rootName === '' ? 'Selected folder' : rootName;
  return { rootName: resolvedRoot, files, tree: buildPathTree(resolvedRoot, files) };
}

export async function readScannedFile(file: ScannedFile): Promise<File> {
  if (file.source === 'browser') {
    return file.file;
  }
  return readHandle(file.handle);
}

interface MutableDirectory {
  readonly name: string;
  readonly path: string;
  readonly directories: Map<string, MutableDirectory>;
  readonly files: ScannedFile[];
}

function toNode(directory: MutableDirectory): DirectoryNode {
  const children: DirectoryNode[] = [];
  const directories = [...directory.directories.values()].sort((a, b) => a.name.localeCompare(b.name));
  for (const child of directories) {
    children.push(toNode(child));
  }
  const files = [...directory.files].sort((a, b) => a.name.localeCompare(b.name));
  for (const file of files) {
    children.push({
      name: file.name,
      kind: 'file',
      path: file.path,
      format: file.format,
      size: file.size,
    });
  }
  if (children.length === 0) {
    return { name: directory.name, kind: 'directory', path: directory.path };
  }
  return { name: directory.name, kind: 'directory', path: directory.path, children };
}

export function buildPathTree(rootName: string, files: readonly ScannedFile[]): DirectoryNode {
  const root: MutableDirectory = { name: rootName, path: '', directories: new Map(), files: [] };
  for (const file of files) {
    const segments = file.path.split('/').filter((segment) => segment !== '');
    let current = root;
    for (let index = 0; index < segments.length - 1; index += 1) {
      const segment = segments[index];
      if (segment === undefined) {
        continue;
      }
      let next = current.directories.get(segment);
      if (next === undefined) {
        next = {
          name: segment,
          path: joinPath(current.path, segment),
          directories: new Map(),
          files: [],
        };
        current.directories.set(segment, next);
      }
      current = next;
    }
    current.files.push(file);
  }
  return toNode(root);
}
