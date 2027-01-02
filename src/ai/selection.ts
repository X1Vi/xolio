import type { SelectionInfo } from '../lib/marks';

/** Include nearby EPUB context only for the Simplify action. */
export function simplifyPassage(selection: SelectionInfo): string {
  const before = selection.aiContextBefore ?? '';
  const after = selection.aiContextAfter ?? '';
  if (selection.location.kind !== 'epub' || (before === '' && after === '')) {
    return selection.text;
  }
  return [
    'Context before (reference only):',
    before,
    'Passage to simplify:',
    selection.text,
    'Context after (reference only):',
    after,
  ].join('\n\n');
}
