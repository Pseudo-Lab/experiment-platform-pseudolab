import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '@/App';
import { API_BASE_URL, AUTH_API_BASE_URL, apiFetch } from '@/services/http';
import { authApi } from '@/services/authApi';
import { projectApi, adminApi, adminFeedbackApi, experimentApi, experimentResultApi, decisionApi } from '@/services/api';
import { API_BASE_URL as exampleApiBase } from '@/features/example/lib/apiBase';
const base = '/api/v1';
let requests: string[];
beforeEach(() => {
  vi.stubGlobal('innerWidth', 1280);
  localStorage.clear();
  localStorage.setItem('lang', 'en');
  localStorage.setItem('currentProjectId', 'member-project');
  requests = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const path = String(input); requests.push(path);
    const data = path === '/api/v1/auth/me' ? { authenticated: true, user: { username: 'operator', account_id: 'ops', is_admin: true } }
      : path === '/api/v1/status/' ? { status: 'connected' }
      : [];
    return new Response(JSON.stringify(data), { status: 200 });
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

it('uses the standard API base for project data and the explicit admin endpoint for summaries', async () => {
  expect(API_BASE_URL).toBe(base);
  expect(exampleApiBase).toBe(base);
  expect(AUTH_API_BASE_URL).toBe('/api/v1');
  await projectApi.list(); await adminApi.projects(); await authApi.me(); await authApi.logout();
  expect(requests).toEqual([base + '/projects/', '/api/v1/admin/projects', '/api/v1/auth/me', '/api/v1/auth/logout']);
});

it('expires project data 401s while handling /auth/me inline', async () => {
  vi.mocked(fetch).mockResolvedValue(new Response('{}', { status: 401 }));
  const expired = vi.fn(); window.addEventListener('auth:unauthorized', expired);
  try {
    await authApi.me(); expect(expired).not.toHaveBeenCalled();
    await apiFetch(base + '/projects/'); expect(expired).toHaveBeenCalledTimes(1);
  } finally { window.removeEventListener('auth:unauthorized', expired); }
});

it('blocks member direct workspace navigation before issuing management requests', async () => {
  vi.mocked(fetch).mockImplementation(async input => {
    requests.push(String(input));
    return new Response(JSON.stringify(String(input).includes('/auth/me') ? { authenticated: true, user: { username: 'member', account_id: 'member', is_admin: false } } : {}));
  });
  render(<MemoryRouter initialEntries={['/admin/workspace/experiments/x']}><App /></MemoryRouter>);
  await screen.findByRole('heading', { name: 'Administrator access required.' });
  expect(screen.getByRole('link', { name: 'Back to platform' })).toHaveAttribute('href', '/projects');
  expect(requests.some(path => path.includes('/admin/'))).toBe(false);
});


it.each([
  ['experiment read', () => experimentApi.get('../../accounts?x=1#f'), '/experiments/', '', 'GET'],
  ['experiment update', () => experimentApi.update('../../accounts?x=1#f', { name: 'Safe' }), '/experiments/', '', 'PATCH'],
  ['experiment delete', () => experimentApi.delete('../../accounts?x=1#f'), '/experiments/', '', 'DELETE'],
  ['experiment adoption', () => experimentApi.adoptWinner('../../accounts?x=1#f', 'treatment'), '/experiments/', '/adopt-winner', 'POST'],
  ['experiment result', () => experimentResultApi.getResult('../../accounts?x=1#f'), '/experiments/', '/result', 'GET'],
  ['decisions', () => decisionApi.list('../../accounts?x=1#f'), '/experiments/', '/decisions', 'GET'],
  ['notes', () => decisionApi.listNotes('../../accounts?x=1#f'), '/experiments/', '/learning-notes', 'GET'],
  ['feedback read', () => adminFeedbackApi.get('../../accounts?x=1#f'), '/admin/bug-reports/', '', 'GET'],
  ['feedback update', () => adminFeedbackApi.update('../../accounts?x=1#f', { status: 'resolved' }), '/admin/bug-reports/', '', 'PATCH'],
  ['feedback comment', () => adminFeedbackApi.addComment('../../accounts?x=1#f', 'Safe'), '/admin/bug-reports/', '/comments', 'POST'],
  ['feedback delete', () => adminFeedbackApi.delete('../../accounts?x=1#f'), '/admin/bug-reports/', '', 'DELETE'],
] as const)('keeps %s IDs in one API path segment', async (_name, invoke, resource, suffix, method) => {
  await invoke();
  const prefix = resource.startsWith('/admin/') ? AUTH_API_BASE_URL : base;
  const expected = prefix + resource + encodeURIComponent('../../accounts?x=1#f') + suffix;
  expect(requests).toEqual([expected]);
  expect(new URL(requests[0], location.origin).pathname).toBe(new URL(expected, location.origin).pathname);
  expect(vi.mocked(fetch).mock.calls[0][1]?.method || 'GET').toBe(method);
});
