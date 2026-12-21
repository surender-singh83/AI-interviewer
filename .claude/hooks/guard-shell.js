#!/usr/bin/env node
// PreToolUse (Bash|PowerShell): block destructive or secret-leaking shell commands.
// Exit code 2 blocks the tool call and feeds stderr back to Claude.
let raw = '';
process.stdin.on('data', (chunk) => (raw += chunk));
process.stdin.on('end', () => {
  let input = {};
  try {
    input = JSON.parse(raw || '{}');
  } catch {
    process.exit(0);
  }

  const cmd = String((input.tool_input && input.tool_input.command) || '');
  if (!cmd) process.exit(0);

  const rules = [
    [/prisma\s+migrate\s+reset/i, 'Resetting the database wipes all local data. Ask the developer to run it themselves.'],
    [/prisma\s+db\s+push\b.*--(force-reset|accept-data-loss)/i, 'Destructive `prisma db push`. Use `prisma migrate dev` instead.'],
    [/git\s+push\b.*(\s--force\b|\s-f\b|--force-with-lease)/i, 'Force push is not allowed from Claude.'],
    [/git\s+reset\s+--hard/i, '`git reset --hard` discards work. Ask the developer first.'],
    [/git\s+clean\s+-[a-z]*f/i, '`git clean -f` deletes untracked files. Ask the developer first.'],
    [/docker\s+(compose\s+)?down\b.*(\s-v\b|--volumes)/i, 'Removing Docker volumes deletes the local database. Ask the developer first.'],
    [/\brm\s+-[a-z]*r[a-z]*f?\s+(\/|~|\*|\.\s|\.$)/i, 'Recursive delete of a root/home/wildcard path is blocked.'],
    [/Remove-Item\b.*-Recurse\b.*\s(\\|\/|~|\*|C:\\?)(\s|$)/i, 'Recursive delete of a root/home/wildcard path is blocked.'],
    [
      /\b(cat|type|less|more|head|tail|Get-Content|gc|bat)\b[^|;&]*\.env(\.(local|development|production|staging|test))?(\s|$|["'])/i,
      'Reading .env files would expose secrets. Use .env.example for variable names.',
    ],
    [/\b(printenv|env)\b\s*($|\|)|Get-ChildItem\s+env:/i, 'Dumping environment variables may expose secrets.'],
  ];

  const hit = rules.find(([re]) => re.test(cmd));
  if (hit) {
    process.stderr.write(`Blocked by .claude/hooks/guard-shell.js: ${hit[1]}\n`);
    process.exit(2);
  }
  process.exit(0);
});
