export type DocCategoryId = 'start' | 'reading' | 'ai' | 'reference';

export interface DocCategory {
  readonly id: DocCategoryId;
  readonly label: string;
}

export interface DocStep {
  readonly title: string;
  readonly text: string;
}

export interface DocShortcut {
  readonly keys: string;
  readonly label: string;
}

export type DocCalloutTone = 'note' | 'tip' | 'warning';

export type DocBlock =
  | { readonly kind: 'paragraph'; readonly text: string }
  | { readonly kind: 'heading'; readonly id: string; readonly text: string }
  | { readonly kind: 'list'; readonly ordered?: boolean; readonly items: readonly string[] }
  | { readonly kind: 'steps'; readonly items: readonly DocStep[] }
  | {
      readonly kind: 'callout';
      readonly tone: DocCalloutTone;
      readonly title: string;
      readonly text: string;
    }
  | { readonly kind: 'table'; readonly columns: readonly string[]; readonly rows: readonly (readonly string[])[] }
  | { readonly kind: 'shortcuts'; readonly items: readonly DocShortcut[] }
  | { readonly kind: 'code'; readonly label?: string; readonly text: string };

export interface DocArticle {
  readonly slug: string;
  readonly title: string;
  readonly summary: string;
  readonly category: DocCategoryId;
  readonly blocks: readonly DocBlock[];
}

export interface DocHeading {
  readonly id: string;
  readonly text: string;
}

export interface DocSearchResult {
  readonly article: DocArticle;
  readonly snippet: string;
}
