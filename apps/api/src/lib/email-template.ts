// Plain, brand-neutral HTML email layout shared by every module that sends mail.

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Paragraphs of plain text (escaped) followed by one call-to-action link. */
export function emailLayout(paragraphs: string[], link: { href: string; label: string }): string {
  const body = paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('');
  return `<div style="font-family:system-ui,sans-serif;line-height:1.5;max-width:520px">${body}<p><a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></p></div>`;
}
