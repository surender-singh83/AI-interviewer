// F10-S2 — transcript segmentation. Splits an interview transcript into the parts that are about
// each rubric criterion (= one job skill): the template sections of that skill, then the planned
// questions in them, then the messages saved against each question. Pure: no I/O, no model.

export interface RubricForScoring {
  id: string;
  skillId: string | null;
  skillName: string;
  description: string;
  level1: string;
  level3: string;
  level5: string;
  weight: number;
  mustHave: boolean;
}

export interface SectionForScoring {
  id: string;
  order: number;
  skillId: string | null;
  skillName: string | null;
  questions: {
    id: string;
    order: number;
    text: string;
    intent: string;
    expectedSignals: string[];
  }[];
}

export interface TranscriptMessage {
  id: string;
  seq: number;
  role: 'INTERVIEWER' | 'CANDIDATE' | 'SYSTEM';
  content: string;
  templateQuestionId: string | null;
}

export interface QuestionSegment {
  questionId: string;
  text: string;
  intent: string;
  expectedSignals: string[];
  /** Interviewer and candidate messages about this question, in transcript order. */
  messages: TranscriptMessage[];
}

export interface SkillSegment {
  criterion: RubricForScoring;
  questions: QuestionSegment[];
  /** Words the candidate wrote about this skill. */
  candidateWords: number;
  /** Enough candidate text to score; otherwise the skill is "insufficient data", never a 1. */
  covered: boolean;
}

/** Below this many candidate words about a skill, it is not sent to the model. */
export const MIN_CANDIDATE_WORDS = 12;

/** The prompt's id for a message: short and easy to copy back exactly (`m12` = seq 12). */
export const messageRef = (seq: number) => `m${seq}`;

const normalizeName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');
export const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

/**
 * Sections that assess a criterion: same skill id, or (when an id is missing, e.g. the job skill
 * was deleted) the same skill name. Each section belongs to at most one criterion.
 */
function sectionsByCriterion(rubric: RubricForScoring[], sections: SectionForScoring[]) {
  const claimed = new Set<string>();
  const result = new Map<string, SectionForScoring[]>();
  const ordered = [...sections].sort((a, b) => a.order - b.order);
  for (const criterion of rubric) result.set(criterion.id, []);
  // Ids first, so a name match can never steal a section that an id match owns.
  for (const criterion of rubric) {
    if (!criterion.skillId) continue;
    for (const section of ordered) {
      if (!claimed.has(section.id) && section.skillId === criterion.skillId) {
        claimed.add(section.id);
        result.get(criterion.id)!.push(section);
      }
    }
  }
  for (const criterion of rubric) {
    const name = normalizeName(criterion.skillName);
    for (const section of ordered) {
      if (claimed.has(section.id) || !section.skillName) continue;
      if (normalizeName(section.skillName) === name) {
        claimed.add(section.id);
        result.get(criterion.id)!.push(section);
      }
    }
  }
  for (const list of result.values()) list.sort((a, b) => a.order - b.order);
  return result;
}

export function segmentTranscript(
  input: {
    rubric: RubricForScoring[];
    sections: SectionForScoring[];
    messages: TranscriptMessage[];
  },
  options: { minCandidateWords?: number } = {},
): SkillSegment[] {
  const minWords = options.minCandidateWords ?? MIN_CANDIDATE_WORDS;
  const byQuestion = new Map<string, TranscriptMessage[]>();
  for (const message of [...input.messages].sort((a, b) => a.seq - b.seq)) {
    if (message.role === 'SYSTEM' || !message.templateQuestionId) continue;
    const list = byQuestion.get(message.templateQuestionId) ?? [];
    list.push(message);
    byQuestion.set(message.templateQuestionId, list);
  }

  const sections = sectionsByCriterion(input.rubric, input.sections);
  return input.rubric.map((criterion) => {
    const questions: QuestionSegment[] = [];
    for (const section of sections.get(criterion.id) ?? []) {
      for (const question of [...section.questions].sort((a, b) => a.order - b.order)) {
        const messages = byQuestion.get(question.id) ?? [];
        if (messages.length === 0) continue; // never reached (time ran out, interview ended)
        questions.push({
          questionId: question.id,
          text: question.text,
          intent: question.intent,
          expectedSignals: question.expectedSignals,
          messages,
        });
      }
    }
    const candidateWords = questions
      .flatMap((q) => q.messages)
      .filter((m) => m.role === 'CANDIDATE')
      .reduce((sum, m) => sum + countWords(m.content), 0);
    return { criterion, questions, candidateWords, covered: candidateWords >= minWords };
  });
}
