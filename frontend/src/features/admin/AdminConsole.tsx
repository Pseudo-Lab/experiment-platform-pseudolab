import { UsageTrend } from './UsageTrend';
import { useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useSearchParams, useLocation, useParams } from 'react-router-dom';
import { ShieldCheck, LogOut, ArrowLeft, FlaskConical, FolderOpen, MessageSquare, Search, LockKeyhole, ChevronRight, Inbox, Users, LayoutDashboard } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Badge } from '../../components/ui/badge';
import { IterglowLogo } from '../../components/IterglowLogo';
import { adminApi, adminFeedbackApi, type Project, type Experiment, type BugReport, type AdminProject, type AdminAccount, type AdminOverview } from '../../services/api';
import { BugReportDetail } from '../dashboard/components/BugReportDetail';

const copy = {
  ko: { overview: '운영 현황', totalAccounts: '가입자 수', totalProjects: '프로젝트 수', totalExperiments: '실험 수', runningExperiments: '진행 중인 실험', recent: '최근 30일 신규', allExperiments: '모든 실험 보기', title: '운영 관리', platform: '플랫폼으로 돌아가기',
    projects: '프로젝트', experiments: '실험', feedback: '버그·건의', search: '이름·내용 검색', loading: '운영 데이터를 불러오는 중...',
    error: '운영 데이터를 불러오지 못했습니다.', retry: '다시 시도', empty: '표시할 항목이 없습니다.', name: '이름', project: '프로젝트',
    status: '상태', created: '생성일', readonly: '플랫폼 전체의 조회 전용 목록입니다.',
    draft: '초안', running: '실행 중', paused: '일시 중지', completed: '완료', archived: '보관',
    reported: '접수', in_progress: '확인 중', resolved: '완료', logout: '로그아웃', signingOut: '로그아웃 중...',
    logoutError: '로그아웃하지 못했습니다. 다시 시도해 주세요.', unknownProject: '프로젝트 미지정', notFound: '운영 화면을 찾을 수 없습니다.', readOnlyLabel: '조회 전용', all: '전체',
    experimentsIntro: '모든 프로젝트의 실험과 진행 상태를 확인합니다.', projectsIntro: '플랫폼에 등록된 프로젝트 목록을 확인합니다.', feedbackIntro: '접수된 의견을 확인하고 처리 상황을 관리합니다.', tableHint: '목록을 가로로 스크롤할 수 있습니다.',
    accounts: '사용자', accountsIntro: '가입 계정과 프로젝트 소유·참여 현황을 확인합니다.', owner: '소유자', registrant: '등록 계정',
    noOwner: '소유자 미지정', noRegistrant: '계정 연결 정보 없음', noProfile: '프로필 미등록', joined: '가입일', role: '권한',
    operator: '운영 관리자', member: '일반 사용자', owned: '소유', shared: '참여', viewer: '조회자', editor: '편집자',
    userProjects: '프로젝트 소유·참여 현황', backToAccounts: '사용자 목록으로', userReadOnly: '계정과 참여 현황 조회만 가능합니다. 계정 정지·삭제 및 권한 변경은 지원하지 않습니다.',
    registrantHint: '실험에 저장된 계정과 연결된 정보입니다. 계정 연결이 없는 이전 기록은 확인 불가로 표시합니다.' },
  en: { overview: 'Platform overview', totalAccounts: 'Registered users', totalProjects: 'Total projects', totalExperiments: 'Total experiments', runningExperiments: 'Running experiments', recent: 'New in the last 30 days', allExperiments: 'View all experiments', title: 'Operations', platform: 'Back to platform',
    projects: 'Projects', experiments: 'Experiments', feedback: 'Bugs & suggestions', search: 'Search names and details', loading: 'Loading operations data...',
    error: 'Could not load operations data.', retry: 'Retry', empty: 'No items to display.', name: 'Name', project: 'Project',
    status: 'Status', created: 'Created', readonly: 'Read-only list across all projects.',
    draft: 'Draft', running: 'Running', paused: 'Paused', completed: 'Completed', archived: 'Archived',
    reported: 'Received', in_progress: 'In review', resolved: 'Done', logout: 'Sign out', signingOut: 'Signing out...',
    logoutError: 'Sign out failed. Please try again.', unknownProject: 'No project assigned', notFound: 'Operations page not found.', readOnlyLabel: 'Read only', all: 'All',
    experimentsIntro: 'Review experiments and their status across all projects.', projectsIntro: 'Review the projects registered on the platform.', feedbackIntro: 'Review reported issues and manage their progress.', tableHint: 'You can scroll the list horizontally.',
    accounts: 'Users', accountsIntro: 'Review registered accounts and project ownership and membership.', owner: 'Owner', registrant: 'Registered account',
    noOwner: 'No owner assigned', noRegistrant: 'No linked account', noProfile: 'Profile unavailable', joined: 'Joined', role: 'Role',
    operator: 'Operator', member: 'Member', owned: 'Owned', shared: 'Shared', viewer: 'Viewer', editor: 'Editor',
    userProjects: 'Project ownership & membership', backToAccounts: 'Back to users', userReadOnly: 'Accounts and memberships are read-only. Suspension, deletion and permission changes are not available.',
    registrantHint: 'Account information recorded for this experiment. Older records without an account link are shown as unavailable.' },
};

type Lang = 'ko' | 'en';

const menuIcons = { overview: LayoutDashboard, experiments: FlaskConical, projects: FolderOpen, feedback: MessageSquare, accounts: Users };

function OperationsNav({ lang, view, counts }: { lang: Lang; view: string; counts?: Partial<Record<keyof typeof menuIcons, number>> }) {
  const t = copy[lang];
  return <nav aria-label={t.title} className="flex min-w-0 flex-wrap content-start gap-1 border-b pb-3 md:flex-col md:flex-nowrap md:border-b-0 md:pb-0">
    {(['overview', 'accounts', 'projects', 'experiments', 'feedback'] as const).map(key => {
      const Icon = menuIcons[key];
      return <Button key={key} asChild variant="ghost" className={`h-auto min-h-11 min-w-0 justify-start gap-2 px-3 py-2.5 md:flex-none ${view === key ? 'bg-card font-semibold text-foreground shadow-sm' : 'text-muted-foreground'}`}>
        <Link to={key === 'overview' ? '/admin' : `/admin?view=${key}`} aria-label={`${t[key]}${counts?.[key] !== undefined ? ` (${counts[key]})` : ''}`} title={t[key]} aria-current={view === key ? 'page' : undefined}>
          <Icon size={17} aria-hidden="true" className="hidden shrink-0 md:block" /><span className="whitespace-normal break-words text-left">{t[key]}</span>
          {counts?.[key] !== undefined && <span className="ml-auto hidden rounded px-1.5 py-0.5 text-xs font-normal tabular-nums text-muted-foreground sm:inline">{counts[key]}</span>}
        </Link>
      </Button>;
    })}
  </nav>;
}

function Identity({ accountId, name, email, fallback }: { accountId?: string | null; name?: string | null; email?: string | null; fallback: string }) {
  const label = name || email || fallback;
  return <div className="min-w-0 space-y-1">
    {accountId ? <Link to={`/admin/accounts/${encodeURIComponent(accountId)}`} className="rounded-sm break-words font-medium underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">{label}</Link> : <span className="break-words text-muted-foreground">{label}</span>}
    {name && email && name !== email && <p className="break-all text-xs font-normal text-muted-foreground">{email}</p>}
  </div>;
}

function joinedDate(seconds: number) {
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

function StatusBadge({ status, lang }: { status: Experiment['status'] | BugReport['status']; lang: Lang }) {
  const active = status === 'running';
  const pending = status === 'reported' || status === 'paused' || status === 'in_progress';
  return <Badge variant="outline" className={`gap-1.5 whitespace-nowrap font-medium ${active ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : pending ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-border bg-background text-muted-foreground'}`}>
    <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-emerald-600' : pending ? 'bg-amber-600' : 'bg-muted-foreground'}`} />{copy[lang][status]}
  </Badge>;
}


function UsageDashboard({ lang }: { lang: Lang }) {
  const t = copy[lang];
  const [data, setData] = useState<AdminOverview | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError(false);
    adminApi.overview().then(result => { if (active) setData(result); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [attempt]);
  const metrics = [
    { key: 'accounts', label: t.totalAccounts, recent: 'new_accounts', href: '/admin?view=accounts' },
    { key: 'projects', label: t.totalProjects, recent: 'new_projects', href: '/admin?view=projects' },
    { key: 'experiments', label: t.totalExperiments, recent: 'new_experiments', href: '/admin?view=experiments' },
    { key: 'running_experiments', label: t.runningExperiments, href: '/admin?view=experiments&status=running' },
  ] as const;
  return <div className="grid min-w-0 gap-6 md:grid-cols-[216px_minmax(0,1fr)] md:gap-10">
    <OperationsNav lang={lang} view="overview" />
    <section className="min-w-0 space-y-6">
      <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{t.overview}</h1>
      {error ? <div role="alert" className="space-y-3"><p>{t.error}</p><Button variant="outline" onClick={() => setAttempt(n => n + 1)}>{t.retry}</Button></div>
        : !data ? <p role="status" className="text-sm text-muted-foreground">{t.loading}</p>
        : <><div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-2 sm:grid-cols-2 sm:gap-3 xl:grid-cols-4">
          {metrics.map(metric => <Link key={metric.key} to={metric.href} className="min-w-0 space-y-3 rounded-xl border bg-card p-3 text-card-foreground sm:p-5 hover:border-foreground/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <div className="flex items-center justify-between gap-2 break-keep text-sm font-medium">{metric.label}<ChevronRight size={16} aria-hidden="true" className="shrink-0 text-muted-foreground" /></div>
            <div className="break-all text-xl font-semibold tabular-nums sm:text-3xl">{data[metric.key].toLocaleString(lang)}</div>
            {'recent' in metric && <div className="text-xs text-muted-foreground sm:text-sm">{t.recent} · {data[metric.recent].toLocaleString(lang)}</div>}
          </Link>)}
        </div>
          {data.daily?.length && data.daily.every(day => Number.isInteger(day.cumulative_accounts)) ? <UsageTrend daily={data.daily} lang={lang} /> :
            <p role="status" className="text-sm text-muted-foreground">{lang === 'ko' ? '일별 집계를 불러올 수 없습니다.' : 'Daily counts are unavailable.'}</p>}
        </>}
    </section>
  </div>;
}

function OperationsList({ lang }: { lang: Lang }) {
  const t = copy[lang];
  const [params] = useSearchParams();
  const view = params.get('view') === 'accounts' ? 'accounts' : params.get('view') === 'projects' ? 'projects' : params.get('view') === 'feedback' ? 'feedback' : 'experiments';
  const [query, setQuery] = useState('');
  const [data, setData] = useState<{ projects: AdminProject[]; experiments: Awaited<ReturnType<typeof adminApi.experiments>>; feedback: BugReport[] } | null>(null);
  const [accountRows, setAccountRows] = useState<AdminAccount[] | null>(null);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountsError, setAccountsError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(false); setData(null);
    Promise.all([adminApi.projects(), adminApi.experiments(), adminFeedbackApi.list()])
      .then(([projects, experiments, feedback]) => { if (active) setData({ projects, experiments, feedback }); })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [attempt]);
  useEffect(() => {
    if (view !== 'accounts') return;
    let active = true;
    setAccountsLoading(true); setAccountsError(false); setAccountRows(null);
    adminApi.accounts().then(rows => { if (active) setAccountRows(rows); })
      .catch(() => { if (active) setAccountsError(true); })
      .finally(() => { if (active) setAccountsLoading(false); });
    return () => { active = false; };
  }, [attempt, view === 'accounts']);
  const term = query.trim().toLocaleLowerCase();
  const projectName = (experiment: Pick<Experiment, 'project_id' | 'product'>) => data?.projects.find(p => p.id === (experiment.project_id || experiment.product))?.name || t.unknownProject;
  const projects = data?.projects.filter(p => `${p.name} ${p.owner_display_name || ''} ${p.owner_email || ''}`.toLocaleLowerCase().includes(term)) || [];
  const runningOnly = view === 'experiments' && params.get('status') === 'running';
  const heading = runningOnly ? t.runningExperiments : t[view];
  const experiments = data?.experiments.filter(e => (!runningOnly || e.status === 'running') && `${e.name} ${projectName(e)} ${e.registrant_display_name || ''} ${e.registrant_email || ''}`.toLocaleLowerCase().includes(term)) || [];
  const feedback = data?.feedback.filter(r => `${r.title} ${r.description || ''}`.toLocaleLowerCase().includes(term)) || [];
  const accounts = accountRows?.filter(a => `${a.display_name || ''} ${a.email || ''}`.toLocaleLowerCase().includes(term)) || [];
  const total = view === 'accounts' ? accounts.length : view === 'projects' ? projects.length : view === 'feedback' ? feedback.length : experiments.length;
  const cell = 'px-4 py-4 text-left text-sm';
  const RowIcon = menuIcons[view];
  const intro = view === 'accounts' ? t.accountsIntro : view === 'experiments' ? t.experimentsIntro : view === 'projects' ? t.projectsIntro : t.feedbackIntro;
  const counts = data ? { projects: data.projects.length, experiments: data.experiments.length, feedback: data.feedback.length, accounts: accountRows?.length } : undefined;
  const busy = loading || (view === 'accounts' && accountsLoading);
  const failed = error || (view === 'accounts' && accountsError);
  const ready = data && (view !== 'accounts' || accountRows !== null);
  return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[216px_minmax(0,1fr)] md:gap-10">
    <OperationsNav lang={lang} view={view} counts={counts} />
    <section className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2"><h1 className="text-2xl font-bold tracking-tight md:text-3xl">{heading}</h1>{!runningOnly && <p className="text-sm leading-relaxed text-muted-foreground">{intro}</p>}{runningOnly && <Link className="inline-flex min-h-11 items-center rounded-sm text-sm underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" to="/admin?view=experiments">{t.allExperiments}</Link>}</div>
        {view !== 'feedback' && <span className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1.5 text-xs text-muted-foreground" title={view === 'accounts' ? t.userReadOnly : t.readonly}><LockKeyhole size={13} aria-hidden="true" />{t.readOnlyLabel}</span>}
      </div>
      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
          <div className="relative w-full sm:max-w-sm"><Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label={t.search} placeholder={t.search} value={query} onChange={e => setQuery(e.target.value)} className="h-10 bg-background pl-9 shadow-none" />
          </div>
          {ready && <span className="text-xs tabular-nums text-muted-foreground">{runningOnly ? t.running : t.all} {total}</span>}
        </div>
        {busy && <p role="status" className="px-4 py-12 text-center text-sm text-muted-foreground">{t.loading}</p>}
        {failed && <div role="alert" className="space-y-4 px-4 py-10 text-center"><p className="text-sm">{t.error}</p><Button variant="outline" onClick={() => setAttempt(n => n + 1)}>{t.retry}</Button></div>}
        {ready && !busy && !failed && (!total ? <div className="flex flex-col items-center gap-3 px-4 py-14"><Inbox size={24} aria-hidden="true" className="text-muted-foreground" /><p className="text-sm text-muted-foreground">{t.empty}</p></div> : <div role="region" aria-label={`${heading} · ${t.tableHint}`} tabIndex={0} className="overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring">
          <table className="w-full min-w-[580px]"><caption className="sr-only">{heading}</caption>
            <thead className="border-b bg-muted/25 text-muted-foreground"><tr><th scope="col" className="w-[44%] px-4 py-3 text-left text-xs font-medium">{t.name}</th>
              {view === 'experiments' && <th scope="col" className="min-w-36 px-4 py-3 text-left text-xs font-medium">{t.project}</th>}
              {(view === 'projects' || view === 'experiments') && <th scope="col" title={view === 'experiments' ? t.registrantHint : undefined} className="min-w-44 px-4 py-3 text-left text-xs font-medium">{view === 'projects' ? t.owner : t.registrant}</th>}
              {view === 'accounts' && <><th scope="col" className="px-4 py-3 text-left text-xs font-medium">{t.role}</th><th scope="col" className="px-4 py-3 text-left text-xs font-medium">{t.project}</th></>}
              {(view === 'experiments' || view === 'feedback') && <th scope="col" className="px-4 py-3 text-left text-xs font-medium">{t.status}</th>}<th scope="col" className="px-4 py-3 text-left text-xs font-medium">{view === 'accounts' ? t.joined : t.created}</th></tr></thead>
            <tbody className="divide-y">
              {view === 'projects' && projects.map(p => <tr key={p.id} className="hover:bg-muted/25"><th scope="row" className={`${cell} max-w-xs font-medium`}><span className="flex items-center gap-3"><FolderOpen size={17} aria-hidden="true" className="shrink-0 text-muted-foreground" /><span className="break-words">{p.name}</span></span></th><td className={cell}><Identity accountId={p.owner_account_id} name={p.owner_display_name} email={p.owner_email} fallback={p.owner_account_id ? t.noProfile : t.noOwner} /></td><td className={`${cell} whitespace-nowrap tabular-nums text-muted-foreground`}>{p.created_at.slice(0, 10)}</td></tr>)}
              {view === 'experiments' && experiments.map(e => <tr key={e.id} className="hover:bg-muted/25"><th scope="row" className={`${cell} max-w-xs font-medium`}><span className="flex items-center gap-3"><RowIcon size={17} aria-hidden="true" className="shrink-0 text-muted-foreground" /><span className="break-words">{e.name}</span></span></th><td className={`${cell} max-w-xs break-words text-muted-foreground`}>{projectName(e)}</td><td className={cell}><Identity accountId={e.registrant_account_id} name={e.registrant_display_name} email={e.registrant_email} fallback={e.registrant_account_id ? t.noProfile : t.noRegistrant} /></td><td className={cell}><StatusBadge status={e.status} lang={lang} /></td><td className={`${cell} whitespace-nowrap tabular-nums text-muted-foreground`}>{e.created_at.slice(0, 10)}</td></tr>)}
              {view === 'feedback' && feedback.map(r => <tr key={r.id} className="hover:bg-muted/25"><th scope="row" className={`${cell} max-w-xs font-medium`}><Link className="flex items-center gap-3 rounded-sm underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" to={`/admin/bug-report/${encodeURIComponent(r.id)}`}><MessageSquare size={17} aria-hidden="true" className="shrink-0 text-muted-foreground" /><span className="break-words">{r.title}</span><ChevronRight size={15} aria-hidden="true" className="ml-auto shrink-0 text-muted-foreground" /></Link></th><td className={cell}><StatusBadge status={r.status} lang={lang} /></td><td className={`${cell} whitespace-nowrap tabular-nums text-muted-foreground`}>{r.created_at.slice(0, 10)}</td></tr>)}
              {view === 'accounts' && accounts.map(a => <tr key={a.id} className="hover:bg-muted/25"><th scope="row" className={`${cell} max-w-xs font-medium`}><Identity accountId={a.id} name={a.display_name} email={a.email} fallback={t.noProfile} /></th><td className={cell}><Badge variant="outline" className="whitespace-nowrap">{a.is_admin ? t.operator : t.member}</Badge></td><td className={`${cell} whitespace-nowrap text-muted-foreground`}>{t.owned} {a.owned_projects} · {t.shared} {a.shared_projects}</td><td className={`${cell} whitespace-nowrap tabular-nums text-muted-foreground`}>{joinedDate(a.created_at)}</td></tr>)}
            </tbody>
          </table>
        </div>)}
      </div>
      {view === 'accounts' && <p className="text-xs leading-relaxed text-muted-foreground">{t.userReadOnly}</p>}
    </section>
  </div>;

}

function AccountDetail({ lang }: { lang: Lang }) {
  const t = copy[lang];
  const { accountId } = useParams<{ accountId: string }>();
  const [data, setData] = useState<{ account: AdminAccount; projects: Project[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(false); setData(null);
    if (!accountId) { setLoading(false); setError(true); return; }
    Promise.all([adminApi.account(accountId), adminApi.accountProjects(accountId)])
      .then(([account, projects]) => { if (active) setData({ account, projects }); })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [accountId, attempt]);
  return <section className="min-w-0 space-y-6">
    <Link to="/admin?view=accounts" className="inline-flex items-center gap-2 text-sm underline underline-offset-4"><ArrowLeft size={15} aria-hidden="true" />{t.backToAccounts}</Link>
    {loading && <p role="status">{t.loading}</p>}
    {error && <div role="alert" className="space-y-3"><p>{t.error}</p><Button variant="outline" onClick={() => setAttempt(n => n + 1)}>{t.retry}</Button></div>}
    {data && <>
      <div className="space-y-3"><h1 className="break-words text-2xl font-bold">{data.account.display_name || data.account.email || t.noProfile}</h1>
        {data.account.display_name && data.account.email && data.account.display_name !== data.account.email && <p className="break-all text-sm text-muted-foreground">{data.account.email}</p>}
        <div className="flex flex-wrap items-center gap-3 text-sm"><Badge variant="outline">{data.account.is_admin ? t.operator : t.member}</Badge><span className="text-muted-foreground">{t.joined} · {joinedDate(data.account.created_at)}</span></div>
      </div>
      <h2 className="text-lg font-semibold">{t.userProjects}</h2>
      {!data.projects.length ? <p className="py-6 text-sm text-muted-foreground">{t.empty}</p> : <div role="region" aria-label={`${t.project} · ${t.tableHint}`} tabIndex={0} className="overflow-x-auto rounded-lg border bg-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
        <table className="w-full min-w-[420px]"><thead className="border-b bg-muted/25 text-left text-xs text-muted-foreground"><tr><th scope="col" className="px-4 py-3">{t.project}</th><th scope="col" className="px-4 py-3">{t.role}</th></tr></thead>
          <tbody className="divide-y">{data.projects.map(p => <tr key={p.id}><th scope="row" className="break-words px-4 py-4 text-left text-sm font-medium">{p.name}</th><td className="px-4 py-4 text-sm">{p.access_role === 'owner' ? t.owner : p.access_role === 'editor' ? t.editor : t.viewer}</td></tr>)}</tbody>
        </table>
      </div>}
      <p className="text-xs leading-relaxed text-muted-foreground">{t.userReadOnly}</p>
    </>}
  </section>;
}

export function AdminConsole({ lang, setLang, userLabel, onLogout, hasAccount = true }: { lang: Lang; setLang: (lang: Lang) => void; userLabel?: string; onLogout: () => Promise<void>; hasAccount?: boolean }) {
  const t = copy[lang];
  const location = useLocation();
  const [params] = useSearchParams();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  return <div className="min-h-screen bg-background text-foreground">
    <header className="border-b bg-card"><div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-3 px-4 py-3 md:px-8">
      <Link to="/admin" aria-label={`Iterglow · ${t.title}`} className="flex min-h-11 min-w-[44px] items-center gap-5 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><IterglowLogo lang={lang} /><span className="hidden items-center gap-2 border-l pl-5 text-sm text-muted-foreground lg:inline-flex"><ShieldCheck size={15} aria-hidden="true" />{t.title}</span></Link>
      <div className="flex shrink-0 items-center gap-1 sm:gap-2"><span className="mr-2 hidden max-w-40 truncate text-sm text-muted-foreground lg:block" title={userLabel}>{userLabel}</span>
        <Button variant="ghost" size="sm" className="min-h-10 min-w-10" onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')} aria-label={lang === 'ko' ? 'Switch to English' : '한국어로 전환'}>{lang.toUpperCase()}</Button>
        {hasAccount && <Button asChild variant="outline" className="min-h-10 gap-2 px-2.5 sm:px-3"><Link to="/projects" aria-label={t.platform} title={t.platform}><ArrowLeft size={16} aria-hidden="true" /><span className="hidden sm:inline">{t.platform}</span></Link></Button>}
        <Button variant="ghost" className="min-h-10 gap-2 px-2.5 sm:px-3" aria-label={loggingOut ? t.signingOut : t.logout} title={t.logout} disabled={loggingOut} onClick={async () => { setLoggingOut(true); setLogoutError(false); try { await onLogout(); } catch { setLogoutError(true); } finally { setLoggingOut(false); } }}><LogOut size={16} aria-hidden="true" /><span className="hidden sm:inline">{loggingOut ? t.signingOut : t.logout}</span></Button>
      </div>
    </div></header>
    <main className="mx-auto max-w-7xl space-y-4 px-4 py-6 md:px-8 md:py-10">
      {logoutError && <p role="alert" className="text-sm text-destructive">{t.logoutError}</p>}
      <Routes key={location.pathname}>
        <Route path="/" element={params.has('view') && params.get('view') !== 'overview' ? <OperationsList lang={lang} /> : <UsageDashboard lang={lang} />} />
        <Route path="/accounts/:accountId" element={<div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[216px_minmax(0,1fr)] md:gap-10"><OperationsNav lang={lang} view="accounts" /><AccountDetail lang={lang} /></div>} />
        <Route path="/bug-report/:id" element={<div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[216px_minmax(0,1fr)] md:gap-10"><OperationsNav lang={lang} view="feedback" /><BugReportDetail lang={lang} isAdmin operations /></div>} />
        <Route path="/workspace/*" element={<Navigate to="/admin" replace />} />
        <Route path="*" element={<div className="space-y-4"><p>{t.notFound}</p><Link to="/admin" className="underline">{t.title}</Link></div>} />
      </Routes>
    </main>
  </div>;
}
