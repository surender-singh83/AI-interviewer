import { loadEnvFile } from 'node:process';

import { defineConfig } from 'prisma/config';

// Prisma 7 no longer reads .env itself. Real environment variables win over the file.
try {
  loadEnvFile('.env');
} catch (err) {
  if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Optional so `prisma generate` works without a database (e.g. in CI); migrate commands need it.
  datasource: { url: process.env.DATABASE_URL },
});
