import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import App from '../App';
import { AdminConsole } from '../features/admin/AdminConsole';
import { adminApi, adminFeedbackApi, bugReportApi, projectApi } from '../services/api';

const auth = vi.hoisted(() => ({ user: { username: 'operator', account_id: 'operator-id', is_admin: true } as any, logout: vi.fn() }));
vi.mock('../features/auth/AuthContext', () => ({ AuthProvider: ({ children }: any) => children, useAuth: () => ({ state: 'authenticated', user: auth.user, logout: auth.logout }) }));
vi.mock('../services/api', async importOriginal => {
  const original = await importOriginal<typeof import('../services/api')>();
  return { ...original, adminApi: { overview: vi.fn(), projects: vi.fn(), experiments: vi.fn(), accounts: vi.fn(), account: vi.fn(), accountProjects: vi.fn() },
    adminFeedbackApi: { list: vi.fn(), get: vi.fn(), update: vi.fn(), addComment: vi.fn(), delete: vi.fn() },
    bugReportApi: { ...original.bugReportApi, get: vi.fn(), update: vi.fn() },
    projectApi: { ...original.projectApi, list: vi.fn(), sdkStatus: vi.fn() } };
});
const project = { id: 'private-project-id', name: 'Other project', project_type: 'ab_test', created_at: '2026-12-01', access_role: 'owner' } as const;
const experiment = { id: 'private-experiment-id', name: 'Checkout experiment', project_id: project.id, status: 'running', created_at: '2026-12-01', updated_at: '2026-12-01' } as const;
const daily = Array.from({ length: 30 }, (_, i) => ({
  date: new Date(Date.UTC(2026, 10, 4 + i)).toISOString().slice(0, 10),
  accounts: i === 29 ? 3 : 0, cumulative_accounts: i === 29 ? 8 : 5, projects: i === 28 ? 1 : 0, experiments: i === 27 ? 4 : 0,
}));
const report = { id: 'feedback-id', title: 'Feedback to resolve', category: 'functional', status: 'reported', severity: 'minor', description: 'Steps', attachments: [], comments: [], created_at: '2026-12-01', updated_at: '2026-12-01' } as const;
function show(path = '/admin?view=experiments', lang: 'ko' | 'en' = 'en', app = false) {
  return render(<MemoryRouter initialEntries={[path]}>{app ? <App /> : <Routes><Route path="/admin/*" element={<AdminConsole lang={lang} setLang={vi.fn()} onLogout={auth.logout} userLabel="Operator" />} /></Routes>}</MemoryRouter>);
}
beforeEach(() => {
  localStorage.clear();
  auth.user = { username: 'operator', account_id: 'operator-id', is_admin: true }; auth.logout.mockResolvedValue(undefined);
  vi.mocked(adminApi.projects).mockResolvedValue([project]); vi.mocked(adminApi.experiments).mockResolvedValue([experiment]);
  vi.mocked(adminApi.overview).mockResolvedValue({ daily, accounts: 8, projects: 6, experiments: 5, running_experiments: 2, new_accounts: 3, new_projects: 1, new_experiments: 4 });
  vi.mocked(adminApi.accounts).mockResolvedValue([]);
  vi.mocked(adminApi.accountProjects).mockResolvedValue([]);
  vi.mocked(adminFeedbackApi.list).mockResolvedValue([report] as any); vi.mocked(adminFeedbackApi.get).mockResolvedValue(report as any);
  vi.mocked(projectApi.list).mockResolvedValue([]); vi.mocked(projectApi.sdkStatus).mockResolvedValue({ project_id: 'own', status: 'not_connected' });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ status: 'connected' }) }));
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

it.each(['ko', 'en'] as const)('shows scoped operations lists with search and no raw IDs in %s', async lang => {
  show('/admin?view=experiments', lang); await screen.findByText('Checkout experiment');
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
  expect(adminApi.overview).not.toHaveBeenCalled(); expect(adminApi.projects).not.toHaveBeenCalled(); expect(projectApi.list).not.toHaveBeenCalled();
});
it('fails closed when the admin claim is missing', async () => {
  delete auth.user.is_admin; show('/admin/', 'en', true); await screen.findByRole('heading', { name: '관리자만 접근할 수 있습니다.' });
  expect(adminApi.projects).not.toHaveBeenCalled();
});
it('renders the operations route through App without mounting a project provider', async () => {
  show('/admin/', 'en', true); await screen.findByRole('heading', { name: '운영 현황' }); expect(projectApi.list).not.toHaveBeenCalled();
});
it('keeps a Google admin in the normal project scope on the platform', async () => {
  vi.mocked(projectApi.list).mockResolvedValue([{ ...project, id: 'own', name: 'My own project' }]);
  show('/projects', 'en', true); await screen.findAllByText('My own project');
  expect(screen.queryByText('Other project')).not.toBeInTheDocument(); expect(adminApi.projects).not.toHaveBeenCalled();
});
it('routes accountless recovery operators into operations', async () => {
  auth.user.account_id = null; show('/projects', 'en', true); await screen.findByRole('heading', { name: '운영 현황' }); expect(projectApi.list).not.toHaveBeenCalled(); expect(screen.queryByRole('link', { name: /플랫폼으로 돌아가기/ })).not.toBeInTheDocument();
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

const account = { id: 'account-owner-internal', display_name: 'Project owner', email: 'owner@example.invalid', created_at: 1796083200, is_admin: false, owned_projects: 1, shared_projects: 1 };
it.each(['ko', 'en'] as const)('shows distinct project owners and experiment registered accounts in %s', async lang => {
  vi.mocked(adminApi.projects).mockResolvedValue([{ ...project, owner_account_id: account.id, owner_display_name: account.display_name, owner_email: account.email }]);
  vi.mocked(adminApi.experiments).mockResolvedValue([{ ...experiment, registrant_account_id: 'editor-id', registrant_display_name: 'Registered editor', registrant_email: 'editor@example.invalid' }]);
  show('/admin?view=experiments', lang); await screen.findByRole('link', { name: 'Registered editor' });
  expect(screen.getByText('editor@example.invalid')).toBeInTheDocument(); expect(screen.queryByText('Project owner')).not.toBeInTheDocument();
  expect(adminApi.accounts).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('link', { name: lang === 'ko' ? '프로젝트 (1)' : 'Projects (1)' }));
  expect(screen.getByRole('link', { name: 'Project owner' })).toHaveAttribute('href', '/admin/accounts/account-owner-internal');
  expect(screen.getByText('owner@example.invalid')).toBeInTheDocument(); expect(screen.queryByText(account.id)).not.toBeInTheDocument();
});
it('shows explicit legacy identity fallbacks without internal UUIDs', async () => {
  show('/admin?view=experiments'); await screen.findByText('No linked account');
  fireEvent.click(screen.getByRole('link', { name: 'Projects (1)' })); expect(screen.getByText('No owner assigned')).toBeInTheDocument();
});
it('loads users only on demand and opens read-only project memberships', async () => {
  vi.mocked(adminApi.accounts).mockResolvedValue([account]); vi.mocked(adminApi.account).mockResolvedValue(account);
  vi.mocked(adminApi.accountProjects).mockResolvedValue([{ ...project, access_role: 'editor' }]);
  show(); await screen.findByText('Checkout experiment'); expect(adminApi.accounts).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('link', { name: 'Users' })); await screen.findByRole('link', { name: 'Project owner' });
  expect(screen.getByText('Owned 1 · Shared 1')).toBeInTheDocument(); expect(screen.getByText('Member', { exact: true })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: 'Project owner' })); await screen.findByRole('heading', { name: 'Project owner' });
  expect(adminApi.account).toHaveBeenCalledWith(account.id); expect(adminApi.accountProjects).toHaveBeenCalledWith(account.id);
  expect(screen.getByText('Editor', { exact: true })).toBeInTheDocument(); expect(screen.getByText('Other project', { exact: true })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /delete|suspend|grant|remove/i })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: 'Back to users' })); await screen.findByRole('heading', { name: 'Users' });
});
it('handles profile-less users and searches email without inferring a name', async () => {
  vi.mocked(adminApi.accounts).mockResolvedValue([{ ...account, display_name: null }, { ...account, id: 'unknown-internal', display_name: null, email: null }]);
  show('/admin?view=accounts'); await screen.findByRole('link', { name: 'owner@example.invalid' });
  expect(screen.getByRole('link', { name: 'Profile unavailable' })).toBeInTheDocument(); expect(screen.queryByText('unknown-internal')).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'owner@' } }); expect(screen.queryByRole('link', { name: 'Profile unavailable' })).not.toBeInTheDocument();
});
it('retries a failed account lookup without exposing raw errors', async () => {
  vi.mocked(adminApi.account).mockRejectedValueOnce(new Error('secret')).mockResolvedValueOnce(account); show('/admin/accounts/account-owner-internal');
  expect(await screen.findByRole('alert')).not.toHaveTextContent('secret'); fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByRole('heading', { name: 'Project owner' }); expect(screen.getByText('No items to display.')).toBeInTheDocument();
});
it('never displays a late account response after navigating to another user', async () => {
  const other = { ...account, id: 'different-user', display_name: 'Another user', email: 'another@example.invalid' };
  let resolveFirst!: (value: typeof account) => void;
  vi.mocked(adminApi.account).mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; })).mockResolvedValueOnce(other);
  vi.mocked(adminApi.accounts).mockResolvedValue([account, other]);
  show('/admin/accounts/account-owner-internal');
  fireEvent.click(screen.getByRole('link', { name: 'Back to users' }));
  fireEvent.click(await screen.findByRole('link', { name: 'Another user' }));
  await screen.findByRole('heading', { name: 'Another user' });
  await act(async () => { resolveFirst(account); });
  expect(screen.getByRole('heading', { name: 'Another user' })).toBeInTheDocument();
  expect(screen.queryByText('owner@example.invalid')).not.toBeInTheDocument();
});

it('loads only aggregate counts on the landing page and opens the running subset', async () => {
  vi.mocked(adminApi.experiments).mockResolvedValue([experiment, { ...experiment, id: 'draft', name: 'Draft experiment', status: 'draft' }]);
  show('/admin');
  expect(screen.getByRole('status')).toBeInTheDocument();
  expect(await screen.findByRole('link', { name: 'Registered users 8 New in the last 30 days · 3' })).toHaveAttribute('href', '/admin?view=accounts');
  expect(screen.getByRole('link', { name: 'Total projects 6 New in the last 30 days · 1' })).toHaveAttribute('href', '/admin?view=projects');
  expect(screen.getByRole('link', { name: 'Total experiments 5 New in the last 30 days · 4' })).toHaveAttribute('href', '/admin?view=experiments');
  for (const list of [adminApi.accounts, adminApi.projects, adminApi.experiments, adminFeedbackApi.list]) expect(list).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('link', { name: 'Running experiments 2' }));
  await screen.findByText(experiment.name);
  expect(screen.getByRole('heading', { name: 'Running experiments' })).toBeInTheDocument();
  expect(screen.getByText('Running 1')).toBeInTheDocument();
  expect(screen.queryByText('Draft experiment')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: 'View all experiments' }));
  expect(await screen.findByText('Draft experiment')).toBeInTheDocument();
});

it.each(['/admin', '/admin?view=overview'])('distinguishes unavailable data from zero activity and retries at %s', async path => {
  vi.mocked(adminApi.overview).mockRejectedValueOnce(new Error('private details')).mockResolvedValueOnce({
    daily: daily.map(day => ({ ...day, accounts: 0, cumulative_accounts: 0, projects: 0, experiments: 0 })),
    accounts: 0, projects: 0, experiments: 0, running_experiments: 0, new_accounts: 0, new_projects: 0, new_experiments: 0,
  });
  show(path, 'ko');
  expect(await screen.findByRole('alert')).not.toHaveTextContent('private details');
  expect(screen.queryByRole('link', { name: /가입자 수/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
  expect(await screen.findByRole('link', { name: '가입자 수 0 최근 30일 신규 · 0' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '진행 중인 실험 0' })).toBeInTheDocument();
});

it('opens old workspace bookmarks on the overview and switches the daily count series', async () => {
  show('/admin/workspace/project-settings?project=other');
  await screen.findByRole('heading', { name: 'Daily trends' });
  expect(screen.queryByRole('link', { name: /open operations workspace/i })).toBeNull();
  fireEvent.click(screen.getByText('View daily counts'));
  const usersTable = screen.getByRole('table', { name: 'Total users (KST)' });
  expect(usersTable).toHaveTextContent('2026-11-045');
  expect(usersTable).toHaveTextContent('2026-12-025');
  expect(usersTable).toHaveTextContent('2026-12-038');
  fireEvent.click(screen.getByRole('button', { name: 'New projects' }));
  expect(screen.getByRole('button', { name: 'New projects' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('table', { name: 'New projects (KST)' })).toHaveTextContent('2026-12-021');
  expect(adminApi.overview).toHaveBeenCalledTimes(1);
});

it.each(['/placements', '/example/demo', '/metrics/github'])('sends retired tool bookmarks directly to the dashboard at %s', async path => {
  show(path, 'ko', true);
  await screen.findByRole('heading', { name: '일별 추이' });
  expect(projectApi.list).not.toHaveBeenCalled();
});
