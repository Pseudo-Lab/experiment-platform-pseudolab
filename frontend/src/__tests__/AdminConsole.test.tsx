import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import App from '../App';
import { AdminConsole } from '../features/admin/AdminConsole';
import { adminApi, adminFeedbackApi, bugReportApi, projectApi } from '../services/api';

const auth = vi.hoisted(() => ({ user: { username: 'operator', account_id: 'operator-id', is_admin: true } as any, logout: vi.fn() }));
vi.mock('../features/auth/AuthContext', () => ({ AuthProvider: ({ children }: any) => children, useAuth: () => ({ state: 'authenticated', user: auth.user, logout: auth.logout }) }));
vi.mock('../services/api', async importOriginal => {
  const original = await importOriginal<typeof import('../services/api')>();
  return { ...original, adminApi: { projects: vi.fn(), experiments: vi.fn() },
    adminFeedbackApi: { list: vi.fn(), get: vi.fn(), update: vi.fn(), addComment: vi.fn(), delete: vi.fn() },
    bugReportApi: { ...original.bugReportApi, get: vi.fn(), update: vi.fn() },
    projectApi: { ...original.projectApi, list: vi.fn(), sdkStatus: vi.fn() } };
});
const project = { id: 'private-project-id', name: 'Other project', project_type: 'ab_test', created_at: '2026-12-01', access_role: 'owner' } as const;
const experiment = { id: 'private-experiment-id', name: 'Checkout experiment', project_id: project.id, status: 'running', created_at: '2026-12-01', updated_at: '2026-12-01' } as const;
const report = { id: 'feedback-id', title: 'Feedback to resolve', category: 'functional', status: 'reported', severity: 'minor', description: 'Steps', attachments: [], comments: [], created_at: '2026-12-01', updated_at: '2026-12-01' } as const;
function show(path = '/admin', lang: 'ko' | 'en' = 'en', app = false) {
  return render(<MemoryRouter initialEntries={[path]}>{app ? <App /> : <Routes><Route path="/admin/*" element={<AdminConsole lang={lang} setLang={vi.fn()} onLogout={auth.logout} userLabel="Operator" />} /></Routes>}</MemoryRouter>);
}
beforeEach(() => {
  localStorage.clear();
  auth.user = { username: 'operator', account_id: 'operator-id', is_admin: true }; auth.logout.mockResolvedValue(undefined);
  vi.mocked(adminApi.projects).mockResolvedValue([project]); vi.mocked(adminApi.experiments).mockResolvedValue([experiment]);
  vi.mocked(adminFeedbackApi.list).mockResolvedValue([report] as any); vi.mocked(adminFeedbackApi.get).mockResolvedValue(report as any);
  vi.mocked(projectApi.list).mockResolvedValue([]); vi.mocked(projectApi.sdkStatus).mockResolvedValue({ project_id: 'own', status: 'not_connected' });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ status: 'connected' }) }));
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

it.each(['ko', 'en'] as const)('shows scoped operations lists with search and no raw IDs in %s', async lang => {
  show('/admin', lang); await screen.findByText('Checkout experiment');
  expect(screen.getByText('Other project')).toBeInTheDocument(); expect(screen.queryByText('private-project-id')).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'no match' } });
  expect(screen.queryByText('Checkout experiment')).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('link', { name: lang === 'ko' ? '프로젝트 (1)' : 'Projects (1)' }));
  expect(screen.getByText('Other project')).toBeInTheDocument(); expect(screen.queryByText('Checkout experiment')).not.toBeInTheDocument();
});
it('shows an actionable error and retries without disclosing server errors', async () => {
  vi.mocked(adminApi.projects).mockRejectedValueOnce(new Error('secret detail'));
  show(); expect(await screen.findByRole('alert')).not.toHaveTextContent('secret detail');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' })); await screen.findByText('Checkout experiment');
  expect(adminApi.projects).toHaveBeenCalledTimes(2);
});
it('shows empty state and no stale rows after loading', async () => {
  vi.mocked(adminApi.experiments).mockResolvedValue([]); show(); await screen.findByText('No items to display.');
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});
it('uses operations feedback API for state updates and returns to feedback list', async () => {
  vi.mocked(adminFeedbackApi.update).mockResolvedValue({ ...report, status: 'resolved' } as any);
  show('/admin/bug-report/feedback-id'); await screen.findByRole('heading', { name: report.title });
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'resolved' } });
  await waitFor(() => expect(adminFeedbackApi.update).toHaveBeenCalledWith('feedback-id', { status: 'resolved' }));
  expect(bugReportApi.update).not.toHaveBeenCalled(); expect(bugReportApi.get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('link', { name: /Back to feedback/ })); await screen.findByRole('link', { name: report.title });
});
it('uses protected operations attachment URLs', async () => {
  vi.mocked(adminFeedbackApi.get).mockResolvedValue({ ...report, attachments: [{ key: 'pic', name: 'Screenshot', url: '/api/v1/admin/bug-reports/attachments/pic.png', type: 'image/png' }] } as any);
  show('/admin/bug-report/feedback-id'); expect(await screen.findByRole('img', { name: 'Screenshot' })).toHaveAttribute('src', '/api/v1/admin/bug-reports/attachments/pic.png');
});
it('blocks a non-admin direct URL before any operations API call', async () => {
  auth.user.is_admin = false; show('/admin', 'en', true);
  expect(await screen.findByRole('heading', { name: '관리자만 접근할 수 있습니다.' })).toBeInTheDocument();
  expect(adminApi.projects).not.toHaveBeenCalled(); expect(projectApi.list).not.toHaveBeenCalled();
});
it('fails closed when the admin claim is missing', async () => {
  delete auth.user.is_admin; show('/admin/', 'en', true); await screen.findByRole('heading', { name: '관리자만 접근할 수 있습니다.' });
  expect(adminApi.projects).not.toHaveBeenCalled();
});
it('renders the operations route through App without mounting a project provider', async () => {
  show('/admin/', 'en', true); await screen.findByText('Checkout experiment'); expect(projectApi.list).not.toHaveBeenCalled();
});
it('keeps a Google admin in the normal project scope on the platform', async () => {
  vi.mocked(projectApi.list).mockResolvedValue([{ ...project, id: 'own', name: 'My own project' }]);
  show('/projects', 'en', true); await screen.findAllByText('My own project');
  expect(screen.queryByText('Other project')).not.toBeInTheDocument(); expect(adminApi.projects).not.toHaveBeenCalled();
});
it('routes accountless recovery operators into operations', async () => {
  auth.user.account_id = null; show('/projects', 'en', true); await screen.findByText('Checkout experiment'); expect(projectApi.list).not.toHaveBeenCalled(); expect(screen.queryByRole('link', { name: /플랫폼으로 돌아가기/ })).not.toBeInTheDocument();
});
it('keeps logout failure visible and allows retry', async () => {
  auth.logout.mockRejectedValueOnce(new Error('network')); show(); fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  await screen.findByRole('alert'); fireEvent.click(screen.getByRole('button', { name: 'Sign out' })); await waitFor(() => expect(auth.logout).toHaveBeenCalledTimes(2));
});
it('shows legacy files as downloads instead of broken image previews', async () => {
  vi.mocked(adminFeedbackApi.get).mockResolvedValue({ ...report, attachments: [{ key: 'legacy', name: 'Legacy file', url: '/api/v1/admin/bug-reports/feedback-id/legacy-attachments/0', type: 'text/html' }] } as any);
  show('/admin/bug-report/feedback-id'); const link = await screen.findByRole('link', { name: 'Legacy file' });
  expect(link).toHaveAttribute('href', '/api/v1/admin/bug-reports/feedback-id/legacy-attachments/0'); expect(screen.queryByRole('img', { name: 'Legacy file' })).not.toBeInTheDocument();
});
