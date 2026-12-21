import '@testing-library/jest-dom/vitest';

import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';

import { server, TEST_API_URL } from './msw';

// Component tests talk to a mocked API (MSW) at TEST_API_URL; any request without a handler fails
// the test, so nothing reaches the network.
process.env.NEXT_PUBLIC_API_URL = TEST_API_URL;

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  server.resetHandlers();
  cleanup();
});
afterAll(() => server.close());
