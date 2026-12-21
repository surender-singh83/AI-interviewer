'use client';

import type {
  Job,
  RubricCriterion,
  RubricCriterionInput,
  Template,
  TemplateQuestion,
  TemplateSection,
  TemplateSectionInput,
  TemplateStatus,
} from '@aiinterviewer/shared';
import {
  DEFAULT_INTERVIEW_SETTINGS,
  TEMPLATE_MAX_QUESTIONS_PER_SECTION,
  TEMPLATE_MAX_SECTIONS,
} from '@aiinterviewer/shared';
import {
  ArrowDownIcon,
  ArrowRightLeftIcon,
  ArrowUpIcon,
  EllipsisVerticalIcon,
  PencilIcon,
  PlusIcon,
  ShieldAlertIcon,
  SparklesIcon,
  Trash2Icon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';

import { FormAlert } from '@/components/form/form-alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useRegenerateQuestion, useTemplate, useUpdateTemplate } from '@/lib/hooks/use-templates';
import { DIFFICULTY_LABELS, SKILL_WEIGHT_LABELS } from '@/lib/jobs/labels';
import {
  addQuestion,
  addSection,
  moveQuestion,
  moveQuestionToSection,
  moveSection,
  removeQuestion,
  removeSection,
  toSectionsInput,
  updateQuestion,
  updateSection,
  addCriterion,
  removeCriterion,
  skillsWithoutCriterion,
  toRubricInput,
  updateCriterion,
} from '@/lib/templates/edit';
import { editErrorMessage } from '@/lib/templates/errors';
import { criterionFormValues, questionFormValues } from '@/lib/templates/forms';
import { PROTECTED_CHARACTERISTIC_LABELS, templateTotals } from '@/lib/templates/labels';
import { cn } from '@/lib/utils';

import {
  ConfirmDialog,
  NewSectionDialog,
  QuestionDialog,
  RegenerateDialog,
  SectionDialog,
} from './editor/editor-dialogs';
import { CriterionDialog, NewCriterionDialog } from './editor/rubric-dialogs';

type EditorDialog =
  | { kind: 'edit-question'; question: TemplateQuestion }
  | { kind: 'add-question'; section: TemplateSection }
  | { kind: 'regenerate'; question: TemplateQuestion }
  | { kind: 'remove-question'; question: TemplateQuestion; lastInSection: boolean }
  | { kind: 'edit-section'; section: TemplateSection }
  | { kind: 'remove-section'; section: TemplateSection }
  | { kind: 'add-section' }
  | { kind: 'edit-criterion'; criterion: RubricCriterion }
  | { kind: 'remove-criterion'; criterion: RubricCriterion }
  | { kind: 'add-criterion' };

/** Actions offered on sections and questions while a DRAFT is being edited (F08-S9). */
interface Editor {
  busy: boolean;
  open: (dialog: EditorDialog) => void;
  moveQuestion: (question: TemplateQuestion, delta: -1 | 1) => void;
  moveQuestionTo: (question: TemplateQuestion, section: TemplateSection) => void;
  moveSection: (section: TemplateSection, delta: -1 | 1) => void;
}

const flaggedIds = (template: Template) =>
  new Set(
    template.sections.flatMap((s) =>
      s.questions.filter((q) => q.complianceFlags.length > 0).map((q) => q.id),
    ),
  );

/** One version of the plan: totals, sections with questions, and the rubric (F08-S8, S9). */
export function TemplateView({
  templateId,
  status,
  job,
  editable,
}: {
  templateId: string;
  status: TemplateStatus;
  job: Job | undefined;
  /** DRAFT and the user may edit: show the editor actions. */
  editable: boolean;
}) {
  const { data: template, isPending, error } = useTemplate(templateId, status);
  const jobId = job?.id ?? template?.jobId ?? '';
  const update = useUpdateTemplate(jobId, templateId);
  const regenerate = useRegenerateQuestion(jobId, templateId);
  const [dialog, setDialog] = useState<EditorDialog | null>(null);

  if (isPending) return <Skeleton className="h-96 w-full" />;
  if (error) return <FormAlert>{error.message}</FormAlert>;

  const plan: Template = template;
  const settings = job?.settings ?? DEFAULT_INTERVIEW_SETTINGS;
  const unscored = skillsWithoutCriterion(plan, job?.skills ?? []);
  const totals = templateTotals(template);
  const overTime = totals.minutes > settings.durationMinutes;
  const overQuestions = totals.questions > settings.maxQuestions;
  const close = () => setDialog(null);

  /** Warns when a save left more questions flagged than before. */
  function reportSaved(before: Template, after: Template, message: string) {
    const was = flaggedIds(before);
    const fresh = [...flaggedIds(after)].filter((id) => !was.has(id)).length;
    if (fresh > 0) {
      toast.warning(
        `${message} The compliance check flagged ${fresh === 1 ? 'a question' : `${fresh} questions`}; review the red badges.`,
      );
    } else {
      toast.success(message);
    }
  }

  /** Saves the plan rewritten by `change`. Throws on failure (dialogs show the reason). */
  async function save(
    change: (sections: TemplateSectionInput[]) => TemplateSectionInput[],
    message: string,
  ) {
    const saved = await update.mutateAsync({ sections: change(toSectionsInput(plan)) });
    reportSaved(plan, saved, message);
    close();
  }

  /** Saves the rubric rewritten by `change` (no compliance review: only questions are checked). */
  async function saveRubric(
    change: (rubric: RubricCriterionInput[]) => RubricCriterionInput[],
    message: string,
  ) {
    await update.mutateAsync({ rubric: change(toRubricInput(plan)) });
    toast.success(message);
    close();
  }

  /** For one-click actions (moves): failures become a toast. */
  const quick = (change: (sections: TemplateSectionInput[]) => TemplateSectionInput[]) => {
    save(change, 'Order saved.').catch((err: unknown) => toast.error(editErrorMessage(err)));
  };

  const editor: Editor | null = editable
    ? {
        busy: update.isPending || regenerate.isPending,
        open: setDialog,
        moveQuestion: (q, delta) => quick((s) => moveQuestion(s, q.id, delta)),
        moveQuestionTo: (q, target) => quick((s) => moveQuestionToSection(s, q.id, target.id)),
        moveSection: (section, delta) => quick((s) => moveSection(s, section.id, delta)),
      }
    : null;

  let number = 0;

  return (
    <div className="space-y-6">
      <dl className="grid gap-3 sm:grid-cols-3">
        <Stat
          label="Planned time"
          value={`${totals.minutes} / ${settings.durationMinutes} min`}
          warn={overTime}
        />
        <Stat
          label="Questions"
          value={`${totals.questions} / ${settings.maxQuestions} max`}
          warn={overQuestions}
        />
        <Stat
          label="Compliance flags"
          value={
            totals.flaggedQuestions
              ? `${totals.flaggedQuestions} question${totals.flaggedQuestions > 1 ? 's' : ''}`
              : 'None'
          }
          warn={totals.flaggedQuestions > 0}
        />
      </dl>

      {totals.flaggedQuestions > 0 && (
        <FormAlert>
          Some questions may touch protected characteristics. Review the flagged questions before
          approving; the interview must only assess job-related skills.
          {editable && ' Edit or regenerate them to run the check again.'}
        </FormAlert>
      )}
      {editable && (
        <p className="text-sm text-muted-foreground">
          Changes are saved as you make them. Use the menus to edit, reorder, regenerate or remove
          questions and sections.
        </p>
      )}

      {template.sections.map((section, i) => (
        <Card key={section.id}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              <span>
                {i + 1}. {section.title}
              </span>
              <Badge variant="outline">{section.skillName ?? 'General'}</Badge>
            </CardTitle>
            <CardDescription>
              {section.timeBudgetMinutes} min · {section.questions.length} question
              {section.questions.length === 1 ? '' : 's'}
            </CardDescription>
            {editor && (
              <CardAction>
                <SectionMenu
                  editor={editor}
                  section={section}
                  index={i}
                  count={template.sections.length}
                />
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            <ol className="space-y-4">
              {section.questions.map((q, j) => (
                <QuestionItem
                  key={q.id}
                  question={q}
                  number={++number}
                  actions={
                    editor && (
                      <QuestionMenu
                        editor={editor}
                        question={q}
                        index={j}
                        section={section}
                        sections={template.sections}
                      />
                    )
                  }
                />
              ))}
            </ol>
            {editor && section.questions.length < TEMPLATE_MAX_QUESTIONS_PER_SECTION && (
              <Button
                variant="outline"
                size="sm"
                disabled={editor.busy}
                onClick={() => editor.open({ kind: 'add-question', section })}
              >
                <PlusIcon />
                Add question
              </Button>
            )}
          </CardContent>
        </Card>
      ))}

      {editor && template.sections.length < TEMPLATE_MAX_SECTIONS && (
        <Button
          variant="outline"
          disabled={editor.busy}
          onClick={() => editor.open({ kind: 'add-section' })}
        >
          <PlusIcon />
          Add section
        </Button>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Scoring rubric</CardTitle>
          <CardDescription>
            How answers are scored per skill (1 = weak, 3 = adequate, 5 = strong). Overall scores
            are computed from these weights, never by the AI.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Skill</TableHead>
                <TableHead>Weight</TableHead>
                <TableHead>1 · Weak</TableHead>
                <TableHead>3 · Adequate</TableHead>
                <TableHead>5 · Strong</TableHead>
                {editor && (
                  <TableHead className="w-12">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {template.rubric.map((c) => (
                <TableRow key={c.id} className="align-top">
                  <TableCell className="min-w-40 whitespace-normal">
                    <p className="font-medium">{c.skillName}</p>
                    <p className="text-xs text-muted-foreground">{c.description}</p>
                  </TableCell>
                  <TableCell title={SKILL_WEIGHT_LABELS[c.weight]}>{c.weight}</TableCell>
                  <TableCell className="min-w-48 whitespace-normal">{c.level1}</TableCell>
                  <TableCell className="min-w-48 whitespace-normal">{c.level3}</TableCell>
                  <TableCell className="min-w-48 whitespace-normal">{c.level5}</TableCell>
                  {editor && (
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            disabled={editor.busy}
                            aria-label={`Rubric actions for ${c.skillName}`}
                          >
                            <EllipsisVerticalIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onSelect={() => editor.open({ kind: 'edit-criterion', criterion: c })}
                          >
                            <PencilIcon />
                            Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => editor.open({ kind: 'remove-criterion', criterion: c })}
                          >
                            <Trash2Icon />
                            Remove
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {editor && unscored.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="mt-4"
              disabled={editor.busy}
              onClick={() => editor.open({ kind: 'add-criterion' })}
            >
              <PlusIcon />
              Add criterion
            </Button>
          )}
        </CardContent>
      </Card>

      {dialog?.kind === 'edit-question' && (
        <QuestionDialog
          title="Edit question"
          initial={questionFormValues(dialog.question)}
          allowFollowUps={settings.allowFollowUps}
          onClose={close}
          onSubmit={(fields) =>
            save((s) => updateQuestion(s, dialog.question.id, fields), 'Question saved.')
          }
        />
      )}
      {dialog?.kind === 'add-question' && (
        <QuestionDialog
          title={`Add question to “${dialog.section.title}”`}
          allowFollowUps={settings.allowFollowUps}
          onClose={close}
          onSubmit={(fields) =>
            save((s) => addQuestion(s, dialog.section.id, fields), 'Question added.')
          }
        />
      )}
      {dialog?.kind === 'regenerate' && (
        <RegenerateDialog
          questionText={dialog.question.text}
          onClose={close}
          onSubmit={async (instruction) => {
            const saved = await regenerate.mutateAsync({
              questionId: dialog.question.id,
              instruction,
            });
            reportSaved(plan, saved, 'Question regenerated.');
            close();
          }}
        />
      )}
      {dialog?.kind === 'remove-question' && (
        <ConfirmDialog
          title="Remove question?"
          description={
            dialog.lastInSection
              ? 'This is the only question in its section, so the section is removed too.'
              : 'The question is removed from this draft.'
          }
          confirmLabel={dialog.lastInSection ? 'Remove question and section' : 'Remove question'}
          onClose={close}
          onConfirm={() => save((s) => removeQuestion(s, dialog.question.id), 'Question removed.')}
        />
      )}
      {dialog?.kind === 'edit-section' && (
        <SectionDialog
          initial={dialog.section}
          onClose={close}
          onSubmit={(fields) =>
            save((s) => updateSection(s, dialog.section.id, fields), 'Section saved.')
          }
        />
      )}
      {dialog?.kind === 'remove-section' && (
        <ConfirmDialog
          title={`Remove “${dialog.section.title}”?`}
          description={`Its ${dialog.section.questions.length} question${dialog.section.questions.length === 1 ? ' is' : 's are'} removed too. The rubric is not changed.`}
          confirmLabel="Remove section"
          onClose={close}
          onConfirm={() => save((s) => removeSection(s, dialog.section.id), 'Section removed.')}
        />
      )}
      {dialog?.kind === 'edit-criterion' && (
        <CriterionDialog
          skillName={dialog.criterion.skillName}
          initial={criterionFormValues(dialog.criterion)}
          onClose={close}
          onSubmit={(fields) =>
            saveRubric((r) => updateCriterion(r, dialog.criterion.id, fields), 'Rubric saved.')
          }
        />
      )}
      {dialog?.kind === 'remove-criterion' && (
        <ConfirmDialog
          title={`Remove the rubric for “${dialog.criterion.skillName}”?`}
          description="Answers on this skill are then not scored. A skill that still has questions needs a criterion before the plan can be approved."
          confirmLabel="Remove criterion"
          onClose={close}
          onConfirm={() =>
            saveRubric((r) => removeCriterion(r, dialog.criterion.id), 'Criterion removed.')
          }
        />
      )}
      {dialog?.kind === 'add-criterion' && (
        <NewCriterionDialog
          skills={unscored}
          onClose={close}
          onSubmit={(skillId, fields) =>
            saveRubric((r) => addCriterion(r, skillId, fields), 'Criterion added.')
          }
        />
      )}
      {dialog?.kind === 'add-section' && (
        <NewSectionDialog
          skills={job?.skills ?? []}
          allowFollowUps={settings.allowFollowUps}
          onClose={close}
          onSubmit={(fields) => save((s) => addSection(s, fields), 'Section added.')}
        />
      )}
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className={cn('rounded-lg border px-4 py-3', warn && 'border-warning bg-warning/10')}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold">{value}</dd>
    </div>
  );
}

function SectionMenu({
  editor,
  section,
  index,
  count,
}: {
  editor: Editor;
  section: TemplateSection;
  index: number;
  count: number;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          disabled={editor.busy}
          aria-label={`Actions for section ${index + 1}`}
        >
          <EllipsisVerticalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => editor.open({ kind: 'edit-section', section })}>
          <PencilIcon />
          Edit section
        </DropdownMenuItem>
        <DropdownMenuItem disabled={index === 0} onSelect={() => editor.moveSection(section, -1)}>
          <ArrowUpIcon />
          Move up
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={index === count - 1}
          onSelect={() => editor.moveSection(section, 1)}
        >
          <ArrowDownIcon />
          Move down
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={count === 1}
          onSelect={() => editor.open({ kind: 'remove-section', section })}
        >
          <Trash2Icon />
          Remove section
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function QuestionMenu({
  editor,
  question,
  index,
  section,
  sections,
}: {
  editor: Editor;
  question: TemplateQuestion;
  index: number;
  section: TemplateSection;
  sections: TemplateSection[];
}) {
  const only = section.questions.length === 1;
  const targets = sections.filter(
    (s) => s.id !== section.id && s.questions.length < TEMPLATE_MAX_QUESTIONS_PER_SECTION,
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" disabled={editor.busy} aria-label="Question actions">
          <EllipsisVerticalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={() => editor.open({ kind: 'edit-question', question })}>
          <PencilIcon />
          Edit
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => editor.open({ kind: 'regenerate', question })}>
          <SparklesIcon />
          Regenerate with AI
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={index === 0} onSelect={() => editor.moveQuestion(question, -1)}>
          <ArrowUpIcon />
          Move up
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={index === section.questions.length - 1}
          onSelect={() => editor.moveQuestion(question, 1)}
        >
          <ArrowDownIcon />
          Move down
        </DropdownMenuItem>
        {!only && targets.length > 0 && (
          <>
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              Move to section
            </DropdownMenuLabel>
            {targets.map((t) => (
              <DropdownMenuItem key={t.id} onSelect={() => editor.moveQuestionTo(question, t)}>
                <ArrowRightLeftIcon />
                <span className="truncate">{t.title}</span>
              </DropdownMenuItem>
            ))}
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => editor.open({ kind: 'remove-question', question, lastInSection: only })}
        >
          <Trash2Icon />
          Remove
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function QuestionItem({
  question: q,
  number,
  actions,
}: {
  question: TemplateQuestion;
  number: number;
  actions?: ReactNode;
}) {
  const flagged = q.complianceFlags.length > 0;
  return (
    <li
      className={cn(
        'space-y-2 rounded-lg border p-4',
        flagged && 'border-destructive/40 bg-destructive/5',
      )}
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 text-sm font-semibold text-muted-foreground">Q{number}</span>
        <p className="flex-1 leading-relaxed">{q.text}</p>
        {actions && <div className="-mt-1 -mr-2">{actions}</div>}
      </div>
      <div className="flex flex-wrap gap-2 pl-8">
        <Badge variant="secondary">{DIFFICULTY_LABELS[q.difficulty]}</Badge>
        {!q.isAiGenerated && <Badge variant="outline">Written by recruiter</Badge>}
        {q.isAiGenerated && q.editedByUser && <Badge variant="outline">Edited</Badge>}
        {q.complianceFlags.map((f) => (
          <Badge
            key={`${f.source}:${f.category}`}
            variant="destructive"
            title={`${f.source === 'AI' ? 'AI review' : 'Rule check'}: ${f.reason}`}
          >
            <ShieldAlertIcon />
            {PROTECTED_CHARACTERISTIC_LABELS[f.category]}
          </Badge>
        ))}
      </div>
      {flagged && (
        <ul className="space-y-1 pl-8 text-sm text-destructive">
          {q.complianceFlags.map((f) => (
            <li key={`${f.source}:${f.category}`}>
              {f.source === 'AI' ? 'AI review' : 'Rule check'}: {f.reason}
            </li>
          ))}
        </ul>
      )}
      <details className="pl-8 text-sm">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          Intent and what to listen for
        </summary>
        <div className="mt-2 space-y-2">
          <p>
            <span className="font-medium">Intent: </span>
            {q.intent}
          </p>
          <div>
            <p className="font-medium">Strong answers include</p>
            <ul className="list-disc pl-5 text-muted-foreground">
              {q.expectedSignals.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </div>
          {q.followUpHints.length > 0 && (
            <div>
              <p className="font-medium">Follow-up directions</p>
              <ul className="list-disc pl-5 text-muted-foreground">
                {q.followUpHints.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </details>
    </li>
  );
}
