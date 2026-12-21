import { describe, expect, it } from 'vitest';

import { normalizeForMatch, quoteAppearsIn, verifyEvidence } from '../evaluation.evidence';

import { MESSAGES, PG_ANSWER } from './fixtures';

// F10-S4 — evidence verifier: fabricated quotes are flagged and dropped.

describe('quoteAppearsIn', () => {
  it('finds a word-for-word quote', () => {
    expect(quoteAppearsIn('I ran EXPLAIN ANALYZE, found a sequential scan', PG_ANSWER)).toBe(true);
  });

  it('ignores case, line breaks, curly quotes and surrounding quotation marks', () => {
    const text = "We didn't know.\nThe   index   helped a lot";
    expect(quoteAppearsIn('“we didn’t know. the index helped a lot.”', text)).toBe(true);
  });

  it('accepts parts joined by an ellipsis when they appear in that order', () => {
    expect(
      quoteAppearsIn('Our billing report took 40 seconds ... it dropped to 300 ms', PG_ANSWER),
    ).toBe(true);
    expect(
      quoteAppearsIn('it dropped to 300 ms … Our billing report took 40 seconds', PG_ANSWER),
    ).toBe(false);
  });

  it('flags a fabricated or paraphrased quote', () => {
    expect(quoteAppearsIn('I rewrote the whole database layer in Rust', PG_ANSWER)).toBe(false);
    expect(quoteAppearsIn('the report took forty seconds', PG_ANSWER)).toBe(false);
  });

  it('rejects quotes too short to be evidence', () => {
    expect(quoteAppearsIn('it', PG_ANSWER)).toBe(false);
    expect(quoteAppearsIn('...', PG_ANSWER)).toBe(false);
    expect(quoteAppearsIn('   ', PG_ANSWER)).toBe(false);
  });
});

describe('normalizeForMatch', () => {
  it('makes dashes and quotes plain and collapses whitespace', () => {
    expect(normalizeForMatch('  A—B  “c”  ')).toBe('a-b "c"');
  });
});

describe('verifyEvidence', () => {
  it('keeps real quotes with the message they come from', () => {
    const { verified, rejected } = verifyEvidence(
      [{ messageRef: 'm2', quote: 'added a composite index on account_id and issued_at' }],
      MESSAGES,
    );
    expect(rejected).toBe(0);
    expect(verified).toEqual([
      {
        messageId: MESSAGES[1]!.id,
        seq: 2,
        quote: 'added a composite index on account_id and issued_at',
      },
    ]);
  });

  it('drops and counts fabricated quotes', () => {
    const { verified, rejected } = verifyEvidence(
      [
        { messageRef: 'm2', quote: 'I have ten years of PostgreSQL experience' },
        { messageRef: 'm4', quote: 'We compared p95 latency in our APM' },
      ],
      MESSAGES,
    );
    expect(rejected).toBe(1);
    expect(verified.map((v) => v.seq)).toEqual([4]);
  });

  it('never accepts quotes from the interviewer, even with the right ref', () => {
    const { verified, rejected } = verifyEvidence(
      [{ messageRef: 'm3', quote: 'How did you measure it?' }],
      MESSAGES,
    );
    expect(verified).toEqual([]);
    expect(rejected).toBe(1);
  });

  it('re-attributes a real quote that cites the wrong candidate message', () => {
    const { verified } = verifyEvidence(
      [{ messageRef: 'm7', quote: 'We compared p95 latency in our APM' }],
      MESSAGES,
    );
    expect(verified[0]!.seq).toBe(4);
  });

  it('rejects an unknown ref with a made-up quote, and removes duplicates', () => {
    const { verified, rejected } = verifyEvidence(
      [
        { messageRef: 'm99', quote: 'something the candidate never said at all' },
        { messageRef: 'm7', quote: 'I would check the plan with EXPLAIN first' },
        { messageRef: 'm7', quote: 'i would check the plan with explain first.' },
      ],
      MESSAGES,
    );
    expect(rejected).toBe(1);
    expect(verified).toHaveLength(1);
  });
});
