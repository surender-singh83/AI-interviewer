import { API_V1_PREFIX } from '@aiinterviewer/shared';
import { setupServer } from 'msw/node';

export const TEST_API_URL = 'http://api.test';

/** `/auth/login` → `http://api.test/api/v1/auth/login`, for MSW handlers. */
export const apiUrl = (path: string) => `${TEST_API_URL}${API_V1_PREFIX}${path}`;

/** Shared MSW server; tests add handlers with `server.use(...)` (reset after each test). */
export const server = setupServer();
