/** Copy text with a secure-context fallback for older browsers. Never throws. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (text === '') return false;
  try {
    if ('clipboard' in navigator) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy copy path.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.left = '0';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const legacyDocument = document as unknown as {
      execCommand?: (commandId: string) => boolean;
    };
    const copied =
      typeof legacyDocument.execCommand === 'function' ? legacyDocument.execCommand('copy') : false;
    area.remove();
    return copied;
  } catch {
    return false;
  }
}
