#!/usr/bin/env node
// PreToolUse (Edit|Write): block edits to secrets, the lockfile and already-created Prisma migrations.
// Exit code 2 blocks the tool call and feeds stderr back to Claude.
const fs = require('fs');
const path = require('path');

let raw = '';
process.stdin.on('data', (chunk) => (raw += chunk));
process.stdin.on('end', () => {
  let input = {};
  try {
    input = JSON.parse(raw || '{}');
  } catch {
    process.exit(0);
  }

  const file = (input.tool_input && (input.tool_input.file_path || input.tool_input.notebook_path)) || '';
  if (!file) process.exit(0);

  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const rel = path.relative(root, file).split(path.sep).join('/');
  const base = path.basename(rel);

  const rules = [
    {
      hit: /^\.env(\..+)?$/.test(base) && !base.endsWith('.example'),
      reason: `"${rel}" is a secrets file. Update the matching .env.example instead and tell the developer which variable to add locally.`,
    },
    {
      hit: base === 'pnpm-lock.yaml',
      reason: 'pnpm-lock.yaml must not be edited by hand. Use `pnpm add` / `pnpm remove`.',
    },
    {
      hit: /prisma\/migrations\/[^/]+\/migration\.sql$/.test(rel) && fs.existsSync(file),
      reason: `"${rel}" is an existing migration. Change schema.prisma and create a new migration with \`prisma migrate dev\` instead.`,
    },
  ];

  const blocked = rules.find((r) => r.hit);
  if (blocked) {
    process.stderr.write(`Blocked by .claude/hooks/protect-files.js: ${blocked.reason}\n`);
    process.exit(2);
  }
  process.exit(0);
});
