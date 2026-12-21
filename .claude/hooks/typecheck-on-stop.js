#!/usr/bin/env node
// Stop: if TypeScript files changed, run `pnpm typecheck`; on failure, send errors back so Claude fixes them.
// Skips until the monorepo exists (package.json with a typecheck script + node_modules) and git is initialised.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

let raw = '';
process.stdin.on('data', (chunk) => (raw += chunk));
process.stdin.on('end', () => {
  let input = {};
  try {
    input = JSON.parse(raw || '{}');
  } catch {
    process.exit(0);
  }
  // Avoid loops: if Claude is already continuing because of this hook, let it stop.
  if (input.stop_hook_active) process.exit(0);

  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const pkgPath = path.join(root, 'package.json');
  if (!fs.existsSync(pkgPath) || !fs.existsSync(path.join(root, 'node_modules'))) process.exit(0);

  let pkg = {};
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  } catch {
    process.exit(0);
  }
  if (!pkg.scripts || !pkg.scripts.typecheck) process.exit(0);

  const status = spawnSync('git status --porcelain', { cwd: root, shell: true, encoding: 'utf8' });
  if (status.status !== 0) process.exit(0);
  const tsChanged = status.stdout.split('\n').some((line) => /\.(ts|tsx)"?$/.test(line.trim()));
  if (!tsChanged) process.exit(0);

  // The hook runs with the developer's shell PATH. Without pnpm (e.g. an older default Node via nvm),
  // a failure here says nothing about the code, so warn and skip instead of blocking every turn.
  const pnpm = spawnSync('pnpm --version', { cwd: root, shell: true, encoding: 'utf8' });
  if (pnpm.status !== 0) {
    process.stderr.write(
      'typecheck-on-stop: skipped, pnpm not found on PATH. Use Node 24 (`nvm use 24`) and run `corepack enable`.\n',
    );
    process.exit(0);
  }

  const result = spawnSync('pnpm -s typecheck', { cwd: root, shell: true, encoding: 'utf8', timeout: 170000 });
  if (result.status === 0) process.exit(0);

  const output = `${result.stdout || ''}${result.stderr || ''}`.trim().split('\n').slice(-60).join('\n');
  process.stderr.write(`Typecheck failed after your changes. Fix these errors before finishing:\n${output}\n`);
  process.exit(2);
});
