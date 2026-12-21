import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import type { CandidateReport, Recommendation } from '@aiinterviewer/shared';
import { create as createFont, type Font } from 'fontkit';
import PDFDocument from 'pdfkit';

// F11-S10 — the candidate report as a PDF, rendered on the server from the same payload as the
// report page. Internal-only fields are left out on purpose: model and prompt versions, ids,
// error codes and costs never appear in the file.

export const RECOMMENDATION_LABELS: Record<Recommendation, string> = {
  STRONG_YES: 'Strong yes',
  YES: 'Yes',
  MAYBE: 'Maybe',
  NO: 'No',
};

const ROLE_LABELS = { INTERVIEWER: 'Interviewer', CANDIDATE: 'Candidate', SYSTEM: 'System' };
const DECISION_LABELS = { ADVANCE: 'Advance', REJECT: 'Reject', HOLD: 'Hold' };
const END_REASON_LABELS = {
  QUESTIONS_EXHAUSTED: 'All questions covered',
  TIME_UP: 'Time ran out',
  CANDIDATE_ENDED: 'Ended by the candidate',
  INACTIVITY: 'Ended after inactivity',
  POLICY_VIOLATION: 'Ended by the system',
};

/**
 * Embedded Unicode font (DejaVu Sans, permissive DejaVu/Bitstream Vera licence): Latin incl.
 * extended, Greek, Cyrillic and common symbols, so names such as Łukasz or Ζωή print correctly.
 * Loaded once per process; the PDF embeds only the glyphs it uses.
 */
const FONT_FILES = { body: 'DejaVuSans.ttf', bold: 'DejaVuSans-Bold.ttf' } as const;
const fontRequire = createRequire(import.meta.url);
let fonts: { body: Buffer; bold: Buffer; coverage: Font } | undefined;
function loadFonts() {
  if (!fonts) {
    const read = (file: string) =>
      readFileSync(fontRequire.resolve(`dejavu-fonts-ttf/ttf/${file}`));
    const body = read(FONT_FILES.body);
    fonts = { body, bold: read(FONT_FILES.bold), coverage: createFont(body) as Font };
  }
  return fonts;
}

/**
 * Text as the embedded font can draw it: characters it has no glyph for (CJK, Devanagari, emoji,
 * …) become "?" instead of an empty box, tabs become spaces and control characters are dropped
 * to "?". Newlines are kept.
 */
export function pdfSafe(text: string): string {
  const { coverage } = loadFonts();
  let out = '';
  for (const ch of text.normalize('NFC')) {
    const code = ch.codePointAt(0)!;
    if (code === 0x0a) out += ch;
    else if (code === 0x09) out += ' ';
    else if (code < 0x20 || (code >= 0x7f && code < 0xa0)) out += '?';
    else out += coverage.hasGlyphForCodePoint(code) ? ch : '?';
  }
  return out;
}

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '—';
const fmtScore = (n: number | null) => (n === null ? '—' : n.toFixed(2));

/** Renders the report; resolves with the PDF bytes. */
export function renderReportPdf(report: CandidateReport): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 50,
    bufferPages: true,
    info: {
      Title: pdfSafe(
        `Interview report — ${report.candidate.firstName} ${report.candidate.lastName}`,
      ),
      Subject: report.disclaimer,
    },
  });
  const { body, bold } = loadFonts();
  doc.registerFont('Body', body);
  doc.registerFont('Body-Bold', bold);
  doc.font('Body');
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const text = (s: string, opts?: PDFKit.Mixins.TextOptions) => doc.text(pdfSafe(s), opts);
  const heading = (s: string) => {
    doc.moveDown(0.8).font('Body-Bold').fontSize(13).fillColor('#111111');
    text(s);
    doc.moveDown(0.3).font('Body').fontSize(10).fillColor('#222222');
  };
  const muted = (s: string) => {
    doc.fillColor('#666666');
    text(s);
    doc.fillColor('#222222');
  };

  const name = `${report.candidate.firstName} ${report.candidate.lastName}`;
  const ev = report.evaluation;

  // Header
  doc.font('Body-Bold').fontSize(18).fillColor('#111111');
  text('Interview report');
  doc.font('Body').fontSize(11).fillColor('#222222');
  text(`${name} · ${report.candidate.email}`);
  text(`${report.job.title}${report.job.department ? ` · ${report.job.department}` : ''}`);
  doc.fontSize(9);
  muted(`Generated ${fmtDate(report.generatedAt)}`);

  // Disclaimer
  doc.moveDown(0.6).font('Body-Bold').fontSize(10).fillColor('#8a4b00');
  text(
    `${report.disclaimer}. Scores are decision support only; a person makes every hiring decision.`,
  );
  doc.font('Body').fillColor('#222222');

  // Result
  heading('Result');
  if (!ev) {
    text('No evaluation yet.');
  } else if (ev.status !== 'COMPLETED') {
    text(ev.status === 'FAILED' ? 'The evaluation failed.' : 'The evaluation is in progress.');
  } else {
    const overridden = ev.overallScore !== ev.aiOverallScore;
    text(
      ev.insufficientData
        ? 'Overall: insufficient data for an overall result.'
        : `Overall score: ${fmtScore(ev.overallScore)} / 5${overridden ? ` (AI original ${fmtScore(ev.aiOverallScore)})` : ''}`,
    );
    text(
      `Recommendation: ${ev.recommendation ? RECOMMENDATION_LABELS[ev.recommendation] : '—'}${
        ev.recommendation !== ev.aiRecommendation && ev.aiRecommendation
          ? ` (AI original ${RECOMMENDATION_LABELS[ev.aiRecommendation]})`
          : ''
      }`,
    );
    if (ev.summary) {
      doc.moveDown(0.4);
      text(ev.summary);
    }
    if (ev.strengths.length) {
      doc.moveDown(0.4).font('Body-Bold');
      text('Strengths');
      doc.font('Body');
      ev.strengths.forEach((s) => text(`• ${s}`, { indent: 10 }));
    }
    if (ev.concerns.length) {
      doc.moveDown(0.4).font('Body-Bold');
      text('Concerns');
      doc.font('Body');
      ev.concerns.forEach((s) => text(`• ${s}`, { indent: 10 }));
    }
  }
  const latest = report.decisions[0];
  doc.moveDown(0.4);
  text(
    latest
      ? `Decision: ${DECISION_LABELS[latest.decision]} by ${latest.decidedBy.name} on ${fmtDate(latest.createdAt)}${latest.note ? ` — ${latest.note}` : ''}`
      : 'Decision: none recorded yet.',
  );

  // Skill scores
  if (ev?.status === 'COMPLETED' && ev.skillScores.length) {
    heading('Skill scores');
    for (const s of ev.skillScores) {
      doc.moveDown(0.3).font('Body-Bold');
      const score = s.score === null ? 'Insufficient data' : `${s.score} / 5`;
      text(
        `${s.skillName} — ${score}${s.mustHave ? ' · must-have' : ''} · weight ${s.weight}${
          s.overrides.length && s.aiScore !== s.score
            ? ` · AI original ${s.aiScore ?? 'insufficient data'}`
            : ''
        }`,
      );
      doc.font('Body');
      text(s.rationale);
      for (const e of s.evidence) {
        doc.fillColor('#333333');
        text(`“${e.quote}” (message #${e.seq})`, { indent: 10 });
        doc.fillColor('#222222');
      }
      for (const o of s.overrides) {
        muted(
          `Changed from ${o.oldScore ?? 'insufficient data'} to ${o.newScore} by ${o.userName} on ${fmtDate(o.createdAt)}: ${o.reason}`,
        );
      }
    }
  }

  // Interview
  heading('Interview');
  if (!report.interview) {
    text('No interview yet.');
  } else {
    const i = report.interview;
    text(`Started ${fmtDate(i.startedAt)} · ended ${fmtDate(i.endedAt)}`);
    text(
      `Time used: ${Math.round(i.elapsedSeconds / 60)} of ${i.durationMinutes} minutes${
        i.endReason ? ` · ${END_REASON_LABELS[i.endReason]}` : ''
      }`,
    );
    const e = report.eventSummary;
    text(`Tab switches: ${e.tabSwitches} · pastes: ${e.pastes} · reconnects: ${e.reconnects}`);
  }

  // Notes
  if (report.notes.length) {
    heading('Review notes');
    for (const n of report.notes) {
      doc.font('Body-Bold');
      text(`${n.author.name} · ${fmtDate(n.createdAt)}`);
      doc.font('Body');
      text(n.body);
      doc.moveDown(0.3);
    }
  }

  // Transcript
  if (report.transcript.length) {
    heading('Transcript');
    for (const m of report.transcript) {
      doc.font('Body-Bold');
      text(`#${m.seq} ${ROLE_LABELS[m.role]}${m.isFollowUp ? ' (follow-up)' : ''}`);
      doc.font('Body');
      text(m.content);
      doc.moveDown(0.3);
    }
  }

  // Footer on every page: page numbers and the disclaimer.
  const range = doc.bufferedPageRange();
  for (let p = range.start; p < range.start + range.count; p++) {
    doc.switchToPage(p);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('Body').fontSize(8).fillColor('#888888');
    doc.text(
      pdfSafe(`${report.disclaimer} · page ${p + 1} of ${range.count}`),
      50,
      doc.page.height - 30,
      { width: doc.page.width - 100, align: 'center', lineBreak: false },
    );
    doc.page.margins.bottom = bottom;
  }

  doc.end();
  return done;
}
