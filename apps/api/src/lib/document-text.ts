import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';

export type DocumentType = 'pdf' | 'docx';

export const DOCUMENT_MIME_TYPES: Record<DocumentType, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/**
 * Identifies a document by its bytes, not by the client-supplied name or MIME type.
 * PDF: `%PDF-` header. DOCX: a ZIP archive containing `word/document.xml`.
 */
export function detectDocumentType(data: Buffer): DocumentType | null {
  if (data.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  const isZip = data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04;
  if (isZip && data.includes('word/document.xml')) return 'docx';
  return null;
}

/** Collapses runs of spaces and blank lines, trims, and caps the length. */
export function normaliseText(text: string, maxLength: number): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\t\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLength)
    .trim();
}

/** Extracts plain text from a PDF or DOCX. Scanned (image-only) PDFs yield an empty string. */
export async function extractDocumentText(data: Buffer, type: DocumentType): Promise<string> {
  if (type === 'docx') {
    const { value } = await mammoth.extractRawText({ buffer: data });
    return value;
  }
  const parser = new PDFParse({ data: new Uint8Array(data) });
  try {
    const { text } = await parser.getText();
    // pdf-parse marks page breaks with "-- n of m --" lines; they are noise for a JD.
    return text.replace(/^-- \d+ of \d+ --$/gm, '');
  } finally {
    await parser.destroy();
  }
}
