export const DOCS_ROOT = '/docs';

export function isDocsPath(pathname: string): boolean {
  return pathname === DOCS_ROOT || pathname.startsWith(`${DOCS_ROOT}/`);
}

export function docSlugFromPath(pathname: string): string | null {
  if (!isDocsPath(pathname)) {
    return null;
  }
  const remainder = pathname.slice(DOCS_ROOT.length).replace(/^\/+|\/+$/g, '');
  if (remainder === '') {
    return null;
  }
  const segment = remainder.split('/')[0];
  if (segment === undefined || segment === '') {
    return null;
  }
  try {
    const decoded = decodeURIComponent(segment).trim();
    return decoded === '' ? null : decoded;
  } catch {
    return null;
  }
}

export function docHref(slug: string): string {
  return `${DOCS_ROOT}/${encodeURIComponent(slug)}`;
}
