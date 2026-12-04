export async function copyTextToClipboard(doc: Document, text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      /* Fallback to execCommand on pages without async clipboard permission (e.g. non-HTTPS). */
    }
  }
  const textarea = doc.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
  const container = doc.body ?? doc.documentElement;
  container.append(textarea);
  try {
    textarea.focus();
    textarea.select();
    if (!doc.execCommand?.('copy')) {
      throw new Error('无法写入剪贴板，请检查页面权限。');
    }
  } finally {
    textarea.remove();
  }
}
