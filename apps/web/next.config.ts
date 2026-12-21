import path from 'node:path';

import type { NextConfig } from 'next';

import { securityHeaders } from './security-headers';
import { parsePublicEnv } from './src/env';

// Fail `next dev` / `next build` immediately if public env is missing or malformed (F03-S8).
parsePublicEnv();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // F14-S2: the Docker build sets NEXT_OUTPUT=standalone for a minimal server bundle; local
  // `next start` (and CI E2E) keep the default output. Tracing starts at the monorepo root so
  // workspace packages are included.
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const } : {}),
  outputFileTracingRoot: path.resolve(process.cwd(), '../..'),
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        // The Content-Security-Policy is per request (nonce): see src/proxy.ts.
        headers: securityHeaders({ dev: process.env.NODE_ENV !== 'production' }),
      },
    ];
  },
};

export default nextConfig;
