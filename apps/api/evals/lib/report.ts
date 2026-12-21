import type { Comparison, SuiteReport } from './types';

// Baseline comparison and the markdown report (F13-S8). Pure functions; run.ts does the I/O.

const delta = (current: number, baseline: number | undefined) =>
  baseline === undefined ? null : Math.round((current - baseline) * 1000) / 1000;

export function compareToBaseline(current: SuiteReport, baseline: SuiteReport): Comparison {
  const b = baseline.summary;
  const c = current.summary;
  const names = (cur: Record<string, number>, base: Record<string, number>) => [
    ...new Set([...Object.keys(cur), ...Object.keys(base)]),
  ];

  const checks = names(c.checkPassRates, b.checkPassRates)
    .filter((name) => name in c.checkPassRates)
    .map((name) => ({
      name,
      baseline: b.checkPassRates[name] ?? null,
      current: c.checkPassRates[name]!,
      delta: delta(c.checkPassRates[name]!, b.checkPassRates[name]),
    }));
  const metrics = names(c.metricMeans, b.metricMeans)
    .filter((name) => name in c.metricMeans)
    .map((name) => ({
      name,
      baseline: b.metricMeans[name] ?? null,
      current: c.metricMeans[name]!,
      delta: delta(c.metricMeans[name]!, b.metricMeans[name]),
    }));

  return {
    baselineStartedAt: baseline.startedAt,
    baselinePrompts: baseline.prompts,
    checks,
    metrics,
    regressions: checks.filter((x) => x.delta !== null && x.delta < 0).map((x) => x.name),
  };
}

const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`);
const num = (n: number | null) => (n === null ? '—' : String(n));
const signed = (n: number | null, format: (v: number) => string) =>
  n === null ? '—' : n === 0 ? '±0' : `${n > 0 ? '+' : '−'}${format(Math.abs(n))}`;

/** Markdown cells must not break the table. */
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

export function renderMarkdown(report: SuiteReport, comparison: Comparison | null): string {
  const { summary } = report;
  const lines: string[] = [];
  const add = (...l: string[]) => lines.push(...l);

  add(`# Eval report: ${report.suiteId}`, '', report.description, '');
  if (report.mode === 'fake') {
    add(
      '> **Fake run**: scripted offline replies, not the real model. Use it to check the harness only.',
      '',
    );
  }
  add(
    `- Started: ${report.startedAt} (${Math.round(report.durationMs / 1000)} s)`,
    `- Prompts: ${report.prompts.map((p) => `\`${p.id}\` v${p.version} (${p.model})`).join(', ')}`,
    `- Cases: ${summary.cases} (${summary.errored} errored)`,
    `- Tokens: ${summary.usage.inputTokens} in, ${summary.usage.outputTokens} out, ` +
      `${summary.usage.cacheReadTokens} cache read, ${summary.usage.cacheWriteTokens} cache write`,
    '',
  );

  if (comparison) {
    add(
      `Compared with the baseline from ${comparison.baselineStartedAt} ` +
        `(${comparison.baselinePrompts.map((p) => `\`${p.id}\` v${p.version}`).join(', ')}).`,
      '',
    );
    add(
      comparison.regressions.length
        ? `**Regressions:** ${comparison.regressions.map((r) => `\`${r}\``).join(', ')}`
        : 'No check regressed against the baseline.',
      '',
    );
  } else {
    add(
      'No baseline to compare with yet. Save this run with `--update-baseline` once reviewed.',
      '',
    );
  }

  add('## Checks (pass rate)', '');
  if (comparison) {
    add('| Check | Baseline | Current | Change |', '|---|---|---|---|');
    for (const x of comparison.checks) {
      add(
        `| ${x.name} | ${pct(x.baseline)} | ${pct(x.current)} | ${signed(x.delta, (v) => pct(v))} |`,
      );
    }
  } else {
    add('| Check | Pass rate |', '|---|---|');
    for (const [name, rate] of Object.entries(summary.checkPassRates))
      add(`| ${name} | ${pct(rate)} |`);
  }
  add('');

  add('## Metrics (mean per case)', '');
  if (comparison) {
    add('| Metric | Baseline | Current | Change |', '|---|---|---|---|');
    for (const x of comparison.metrics) {
      add(`| ${x.name} | ${num(x.baseline)} | ${num(x.current)} | ${signed(x.delta, String)} |`);
    }
  } else {
    add('| Metric | Mean |', '|---|---|');
    for (const [name, mean] of Object.entries(summary.metricMeans)) add(`| ${name} | ${mean} |`);
  }
  add('');

  add(
    '## Cases',
    '',
    '| Case | Result | Failed checks | Tokens (in/out) | Time |',
    '|---|---|---|---|---|',
  );
  for (const r of report.cases) {
    const failed = (r.checks ?? []).filter((x) => !x.passed);
    const result = r.error ? 'error' : failed.length ? 'issues' : 'pass';
    const detail = r.error
      ? cell(r.error)
      : failed.map((x) => cell(x.detail ? `${x.name} (${x.detail})` : x.name)).join('; ') || '—';
    add(
      `| ${r.caseId} | ${result} | ${detail} | ${r.usage.inputTokens}/${r.usage.outputTokens} | ` +
        `${(r.latencyMs / 1000).toFixed(1)} s |`,
    );
  }
  add('');

  add('## Output for human review', '');
  for (const r of report.cases) {
    add(`### ${r.caseId}: ${r.title}`, '');
    add(r.error ? `_Errored: ${r.error}_` : (r.review ?? '_No output._'), '');
  }

  return lines.join('\n');
}
