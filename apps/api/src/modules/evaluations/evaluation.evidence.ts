// F10-S4 — evidence verifier. Every quote the model gives must be found in what the candidate
// actually wrote. Quotes that cannot be found are dropped and counted, never shown as evidence.
// Pure: no I/O.

import { messageRef, type TranscriptMessage } from './evaluation.segments';

export interface ClaimedEvidence {
  messageRef: string;
  quote: string;
}

export interface VerifiedEvidence {
  messageId: string;
  seq: number;
  /** The quote as the model gave it (already checked against the message). */
  quote: string;
}

/** A quote must have at least this many letters or digits to count as evidence. */
const MIN_QUOTE_CHARS = 8;

/**
 * Comparison form: Unicode-normalised, lower case, typographic quotes and dashes made plain,
 * whitespace collapsed. Lets a quote match despite curly apostrophes or line breaks, nothing more.
 */
export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’‚‛′`]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Strips the quotation marks and trailing punctuation a model tends to add around a quote. */
function trimQuote(part: string): string {
  return part.replace(/^[\s"'«»]+/, '').replace(/[\s"'«».,;:!?]+$/, '');
}

const significant = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, '').length;

/**
 * True when the quote appears in the text. An ellipsis ("..." or "…") may join parts that appear
 * in that order; each part must be found word for word.
 */
export function quoteAppearsIn(quote: string, text: string): boolean {
  const haystack = normalizeForMatch(text);
  const parts = normalizeForMatch(quote)
    .split(/\.{3}|…/)
    .map(trimQuote)
    .filter((p) => p.length > 0);
  if (parts.length === 0 || significant(parts.join('')) < MIN_QUOTE_CHARS) return false;
  let from = 0;
  for (const part of parts) {
    const at = haystack.indexOf(part, from);
    if (at < 0) return false;
    from = at + part.length;
  }
  return true;
}

/**
 * Checks each claimed quote against the candidate messages the model was shown. A quote found in
 * a different candidate message than the one it cites is kept and re-attributed to the message it
 * really came from; anything else is rejected. Duplicates are removed.
 */
export function verifyEvidence(
  claims: readonly ClaimedEvidence[],
  candidateMessages: readonly TranscriptMessage[],
): { verified: VerifiedEvidence[]; rejected: number } {
  const candidates = candidateMessages.filter((m) => m.role === 'CANDIDATE');
  const byRef = new Map(candidates.map((m) => [messageRef(m.seq), m]));
  const verified: VerifiedEvidence[] = [];
  const seen = new Set<string>();
  let rejected = 0;
  for (const claim of claims) {
    const cited = byRef.get(claim.messageRef.trim());
    const source =
      cited && quoteAppearsIn(claim.quote, cited.content)
        ? cited
        : candidates.find((m) => quoteAppearsIn(claim.quote, m.content));
    if (!source) {
      rejected += 1;
      continue;
    }
    const key = `${source.id}:${trimQuote(normalizeForMatch(claim.quote))}`;
    if (seen.has(key)) continue;
    seen.add(key);
    verified.push({ messageId: source.id, seq: source.seq, quote: claim.quote.trim() });
  }
  return { verified, rejected };
}
