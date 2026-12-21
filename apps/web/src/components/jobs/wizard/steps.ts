export const WIZARD_STEPS = [
  { key: 'basics', label: 'Basics' },
  { key: 'description', label: 'Description' },
  { key: 'skills', label: 'Skills' },
  { key: 'settings', label: 'Interview settings' },
] as const;

export type WizardStep = (typeof WIZARD_STEPS)[number]['key'];

export function parseStep(value: string | undefined | null): WizardStep {
  return WIZARD_STEPS.find((s) => s.key === value)?.key ?? 'basics';
}

export function nextStep(step: WizardStep): WizardStep | null {
  const i = WIZARD_STEPS.findIndex((s) => s.key === step);
  return WIZARD_STEPS[i + 1]?.key ?? null;
}

export function previousStep(step: WizardStep): WizardStep | null {
  const i = WIZARD_STEPS.findIndex((s) => s.key === step);
  return i > 0 ? (WIZARD_STEPS[i - 1]?.key ?? null) : null;
}

export function editStepUrl(jobId: string, step: WizardStep): string {
  return `/jobs/${jobId}/edit?step=${step}`;
}
