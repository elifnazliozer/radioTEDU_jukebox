import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { server } from './test/mswServer';

describe('jukebox controller guest entry', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('creates a guest session through the cookie-based HTTP API without storing a token in local storage', async () => {
    let requestBody: unknown;
    let authTransport: string | null = null;
    server.use(
      http.post(/\/api\/v1\/auth\/guest$/, async ({ request }) => {
        requestBody = await request.json();
        authTransport = request.headers.get('x-auth-transport');
        return HttpResponse.json({
          success: true,
          data: {
            user: {
              id: 'guest-1',
              display_name: 'Test Guest',
              is_guest: true,
              total_songs_added: 0,
              role: 'guest',
            },
          },
        }, { status: 201 });
      }),
    );

    const user = userEvent.setup();
    const { container } = render(<App />);
    const nameInput = container.querySelector('.login-card input');
    const quickStartButton = container.querySelector('.login-card button');

    expect(nameInput).not.toBeNull();
    expect(quickStartButton).not.toBeNull();
    await user.type(nameInput as HTMLInputElement, 'Test Guest');
    await user.click(quickStartButton as HTMLButtonElement);

    expect(await screen.findByText('Test Guest')).toBeInTheDocument();
    await waitFor(() => expect(requestBody).toEqual({ display_name: 'Test Guest' }));
    expect(authTransport).toBe('cookie');
    expect(localStorage.getItem('token')).toBeNull();
    expect(JSON.parse(localStorage.getItem('user') || 'null')).toMatchObject({
      id: 'guest-1',
      role: 'guest',
    });
  });

  it('does not create a session when the guest name is empty', async () => {
    const { container } = render(<App />);
    const quickStartButton = container.querySelector('.login-card button');

    fireEvent.click(quickStartButton as HTMLButtonElement);

    expect(localStorage.getItem('token')).toBeNull();
    expect(container.querySelector('.login-card')).toBeInTheDocument();
  });

  it('switches the interface language and remembers the choice', async () => {
    localStorage.setItem('jukebox_lang', 'tr');
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByRole('heading', { name: 'Sıraya gir' })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('tr');

    await user.click(screen.getByRole('button', { name: 'Switch to English' }));

    expect(screen.getByRole('heading', { name: 'Join the queue' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("What's your name?")).toBeInTheDocument();
    expect(localStorage.getItem('jukebox_lang')).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });
});

describe('jukebox controller RadioTEDU account sign-in', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('jukebox_lang', 'tr');
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('signs in with an existing RadioTEDU account session instead of opening the account screen', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    server.use(
      http.get(/\/api\/v1\/auth\/web\/session$/, () => HttpResponse.json({
        success: true,
        data: { user: { id: 'member-1', display_name: 'Elif Nazlı Özer', is_guest: false, role: 'user', total_songs_added: 0 }, csrf_token: 'csrf' },
      })),
    );
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Üye girişi' }));

    await waitFor(() => expect(JSON.parse(localStorage.getItem('user') || 'null')).toMatchObject({ id: 'member-1', is_guest: false }));
    expect(assign).not.toHaveBeenCalled();
    expect(screen.queryByText(/oturum/i)).toBeNull();
  });

  it('opens the RadioTEDU account screen when nobody is signed in', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    server.use(
      http.get(/\/api\/v1\/auth\/web\/session$/, () => HttpResponse.json({ success: false, error: 'No token provided' }, { status: 401 })),
    );
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'RadioTEDU hesabı oluştur' }));

    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    const target = new URL(String(assign.mock.calls[0]?.[0]));
    expect(target.pathname).toBe('/profilim/');
    expect(target.searchParams.get('hesap')).toBe('kayit');
    expect(localStorage.getItem('user')).toBeNull();
  });

  it('signs a member in inside the jukebox without leaving the page', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    let loginBody: unknown;
    server.use(
      http.get(/\/api\/v1\/auth\/web\/session$/, () => HttpResponse.json({ success: false }, { status: 401 })),
      http.post(/\/api\/v1\/auth\/login$/, async ({ request }) => {
        loginBody = await request.json();
        return HttpResponse.json({
          success: true,
          data: { user: { id: 'member-2', display_name: 'Elif Nazlı Özer', is_guest: false, role: 'user', total_songs_added: 0 }, expires_in: 900 },
        });
      }),
    );
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Üye girişi' }));
    const dialog = await screen.findByRole('dialog', { name: 'Üye girişi' });
    await user.type(within(dialog).getByLabelText('Kullanıcı adı / e-posta'), 'elif@tedu.edu.tr');
    await user.type(within(dialog).getByLabelText('Şifre'), 'gizli-sifre');
    await user.click(within(dialog).getByRole('button', { name: 'Giriş yap' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Üye girişi' })).toBeNull());
    expect(loginBody).toEqual({ email: 'elif@tedu.edu.tr', password: 'gizli-sifre' });
    expect(JSON.parse(localStorage.getItem('user') || 'null')).toMatchObject({ id: 'member-2', is_guest: false });
    expect(assign).not.toHaveBeenCalled();
  });

  it('keeps the sign-in dialog open with a message when the password is wrong', async () => {
    server.use(
      http.get(/\/api\/v1\/auth\/web\/session$/, () => HttpResponse.json({ success: false }, { status: 401 })),
      http.post(/\/api\/v1\/auth\/login$/, () => HttpResponse.json(
        { success: false, error: 'Invalid credentials', code: 'INVALID_CREDENTIALS' },
        { status: 401 },
      )),
    );
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Üye girişi' }));
    const dialog = await screen.findByRole('dialog', { name: 'Üye girişi' });
    await user.type(within(dialog).getByLabelText('Kullanıcı adı / e-posta'), 'elif@tedu.edu.tr');
    await user.type(within(dialog).getByLabelText('Şifre'), 'yanlis');
    await user.click(within(dialog).getByRole('button', { name: 'Giriş yap' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Giriş yapılamadı. Bilgilerinizi kontrol edin.');
    expect(localStorage.getItem('user')).toBeNull();
  });
});
