import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiUrl, server } from '@/test/msw';
import { renderWithProviders } from '@/test/render';

import { LoginForm } from '../login-form';

// F13-S5 sample form test: React Testing Library + the shared Zod schema + a mocked API (MSW).

const router = { replace: vi.fn(), refresh: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const session = {
  user: {
    id: '0b6f1f0e-1d7c-4a37-9a8a-1c9f3f3b2d11',
    email: 'jane.doe@example.com',
    name: 'Jane Doe',
    role: 'RECRUITER',
    status: 'ACTIVE',
    lastLoginAt: null,
  },
  org: { id: '1c9f3f3b-2d11-4a37-9a8a-0b6f1f0e1d7c', name: 'Acme Demo' },
};

describe('LoginForm', () => {
  beforeEach(() => vi.clearAllMocks());

  it('validates with the shared schema before calling the API', async () => {
    const calls = vi.fn();
    server.use(http.post(apiUrl('/auth/login'), () => (calls(), HttpResponse.json(session))));
    const { user, getByRole, findAllByText } = renderWithProviders(<LoginForm />);
    await user.click(getByRole('button', { name: 'Sign in' }));
    expect((await findAllByText(/email|password/i)).length).toBeGreaterThan(0);
    expect(getByRole('textbox', { name: 'Work email' })).toHaveAttribute('aria-invalid', 'true');
    expect(calls).not.toHaveBeenCalled();
  });

  it('signs in and goes to the requested page', async () => {
    let body: unknown;
    server.use(
      http.post(apiUrl('/auth/login'), async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(session);
      }),
    );
    const { user, getByLabelText, getByRole } = renderWithProviders(<LoginForm next="/jobs" />);
    await user.type(getByLabelText('Work email'), 'jane.doe@example.com');
    await user.type(getByLabelText('Password'), 'correct-horse-battery');
    await user.click(getByRole('button', { name: 'Sign in' }));
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith('/jobs'));
    expect(body).toEqual({ email: 'jane.doe@example.com', password: 'correct-horse-battery' });
  });

  it('shows the API error and clears the password on bad credentials', async () => {
    server.use(
      http.post(apiUrl('/auth/login'), () =>
        HttpResponse.json(
          {
            error: {
              code: 'UNAUTHORIZED',
              message: 'Email or password is incorrect',
              requestId: 'r1',
            },
          },
          { status: 401 },
        ),
      ),
    );
    const { user, getByLabelText, getByRole, findByText } = renderWithProviders(<LoginForm />);
    await user.type(getByLabelText('Work email'), 'jane.doe@example.com');
    await user.type(getByLabelText('Password'), 'wrong-password-1');
    await user.click(getByRole('button', { name: 'Sign in' }));
    expect(await findByText('Email or password is incorrect')).toBeInTheDocument();
    expect(getByLabelText('Password')).toHaveValue('');
    expect(router.replace).not.toHaveBeenCalled();
  });
});
