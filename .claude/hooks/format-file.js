#!/usr/bin/env node
// PostToolUse (Edit|Write): format the edited file with the repo's Prettier.
// Silently does nothing until Prettier is installed (F01) — never blocks.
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

  const file =
    (input.tool_response && input.tool_response.filePath) || (input.tool_input && input.tool_input.file_path) || '';
  if (!file || !/\.(ts|tsx|js|jsx|mjs|cjs|json|css|scss|md|mdx|ya?ml|html)$/i.test(file)) process.exit(0);
  if (!fs.existsSync(file)) process.exit(0);

  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const isWin = process.platform === 'win32';
  const bin = path.join(root, 'node_modules', '.bin', isWin ? 'prettier.cmd' : 'prettier');
  if (!fs.existsSync(bin)) process.exit(0);

  spawnSync(`"${bin}" --write --ignore-unknown --log-level silent "${file}"`, {
    cwd: root,
    shell: true,
    stdio: 'ignore',
    timeout: 30000,
  });
  process.exit(0);
});
