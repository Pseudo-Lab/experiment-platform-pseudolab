import { useEffect, useState } from 'react';
import { Link, Route, Routes, useSearchParams, useLocation } from 'react-router-dom';
import { ShieldCheck, LogOut, ArrowLeft, FlaskConical, FolderOpen, MessageSquare, Search, LockKeyhole, ChevronRight, Inbox } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Badge } from '../../components/ui/badge';
import { IterglowLogo } from '../../components/IterglowLogo';
import { adminApi, adminFeedbackApi, type Project, type Experiment, type BugReport } from '../../services/api';
import { BugReportDetail } from '../dashboard/components/BugReportDetail';

const copy = {
  ko: { title: '운영 관리', platform: '플랫폼으로 돌아가기',
    projects: '프로젝트', experiments: '실험', feedback: '버그·건의', search: '이름·내용 검색', loading: '운영 데이터를 불러오는 중...',
    error: '운영 데이터를 불러오지 못했습니다.', retry: '다시 시도', empty: '표시할 항목이 없습니다.', name: '이름', project: '프로젝트',
    status: '상태', created: '생성일', readonly: '전체 목록은 조회 전용입니다. 프로젝트 작업은 일반 플랫폼에서 진행하세요.',
    draft: '초안', running: '실행 중', paused: '일시 중지', completed: '완료', archived: '보관',
    reported: '접수', in_progress: '확인 중', resolved: '완료', logout: '로그아웃', signingOut: '로그아웃 중...',
    logoutError: '로그아웃하지 못했습니다. 다시 시도해 주세요.', unknownProject: '프로젝트 미지정', notFound: '운영 화면을 찾을 수 없습니다.', readOnlyLabel: '조회 전용', all: '전체',
    experimentsIntro: '모든 프로젝트의 실험과 진행 상태를 확인합니다.', projectsIntro: '플랫폼에 등록된 프로젝트 목록을 확인합니다.', feedbackIntro: '접수된 의견을 확인하고 처리 상황을 관리합니다.', tableHint: '목록을 가로로 스크롤할 수 있습니다.' },
  en: { title: 'Operations', platform: 'Back to platform',
    projects: 'Projects', experiments: 'Experiments', feedback: 'Bugs & suggestions', search: 'Search names and details', loading: 'Loading operations data...',
    error: 'Could not load operations data.', retry: 'Retry', empty: 'No items to display.', name: 'Name', project: 'Project',
    status: 'Status', created: 'Created', readonly: 'These global lists are read-only. Use the platform for project work.',
    draft: 'Draft', running: 'Running', paused: 'Paused', completed: 'Completed', archived: 'Archived',
    reported: 'Received', in_progress: 'In review', resolved: 'Done', logout: 'Sign out', signingOut: 'Signing out...',
    logoutError: 'Sign out failed. Please try again.', unknownProject: 'No project assigned', notFound: 'Operations page not found.', readOnlyLabel: 'Read only', all: 'All',
    experimentsIntro: 'Review experiments and their status across all projects.', projectsIntro: 'Review the projects registered on the platform.', feedbackIntro: 'Review reported issues and manage their progress.', tableHint: 'You can scroll the list horizontally.' },
};

type Lang = 'ko' | 'en';

const menuIcons = { experiments: FlaskConical, projects: FolderOpen, feedback: MessageSquare };

function OperationsNav({ lang, view, counts }: { lang: Lang; view: string; counts?: { projects: number; experiments: number; feedback: number } }) {
  const t = copy[lang];
  return <nav aria-label={t.title} className="flex min-w-0 gap-1 border-b pb-3 md:flex-col md:border-b-0 md:pb-0">
    {(['experiments', 'projects', 'feedback'] as const).map(key => {
      const Icon = menuIcons[key];
      return <Button key={key} asChild variant="ghost" className={`h-auto min-h-11 min-w-0 flex-1 justify-start gap-2 px-3 py-2.5 md:flex-none ${view === key ? 'bg-card font-semibold text-foreground shadow-sm' : 'text-muted-foreground'}`}>
        <Link to={`/admin?view=${key}`} aria-label={`${t[key]}${counts ? ` (${counts[key]})` : ''}`} title={t[key]} aria-current={view === key ? 'page' : undefined}>
          <Icon size={17} aria-hidden="true" className="hidden shrink-0 md:block" /><span className="truncate">{t[key]}</span>
          {counts && <span className="ml-auto hidden rounded px-1.5 py-0.5 text-xs font-normal tabular-nums text-muted-foreground sm:inline">{counts[key]}</span>}
        </Link>
      </Button>;
    })}
  </nav>;
}

function StatusBadge({ status, lang }: { status: Experiment['status'] | BugReport['status']; lang: Lang }) {
  const active = status === 'running';
  const pending = status === 'reported' || status === 'paused' || status === 'in_progress';
  return <Badge variant="outline" className={`gap-1.5 whitespace-nowrap font-medium ${active ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : pending ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-border bg-background text-muted-foreground'}`}>
    <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-emerald-600' : pending ? 'bg-amber-600' : 'bg-muted-foreground'}`} />{copy[lang][status]}
  </Badge>;
}


function Overview({ lang }: { lang: Lang }) {
  const t = copy[lang];
  const [params] = useSearchParams();
  const view = params.get('view') === 'projects' ? 'projects' : params.get('view') === 'feedback' ? 'feedback' : 'experiments';
  const [query, setQuery] = useState('');
  const [data, setData] = useState<{ projects: Project[]; experiments: Awaited<ReturnType<typeof adminApi.experiments>>; feedback: BugReport[] } | null>(null);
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
  const term = query.trim().toLocaleLowerCase();
  const projectName = (experiment: Pick<Experiment, 'project_id' | 'product'>) => data?.projects.find(p => p.id === (experiment.project_id || experiment.product))?.name || t.unknownProject;
  const projects = data?.projects.filter(p => p.name.toLocaleLowerCase().includes(term)) || [];
  const experiments = data?.experiments.filter(e => `${e.name} ${projectName(e)}`.toLocaleLowerCase().includes(term)) || [];
  const feedback = data?.feedback.filter(r => `${r.title} ${r.description || ''}`.toLocaleLowerCase().includes(term)) || [];
  const total = view === 'projects' ? projects.length : view === 'feedback' ? feedback.length : experiments.length;
  const cell = 'px-4 py-4 text-left text-sm';
  const RowIcon = menuIcons[view];
  const intro = view === 'experiments' ? t.experimentsIntro : view === 'projects' ? t.projectsIntro : t.feedbackIntro;
  const counts = data ? { projects: data.projects.length, experiments: data.experiments.length, feedback: data.feedback.length } : undefined;
  return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[216px_minmax(0,1fr)] md:gap-10">
    <OperationsNav lang={lang} view={view} counts={counts} />
    <section className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2"><h1 className="text-2xl font-bold tracking-tight md:text-3xl">{t[view]}</h1><p className="text-sm leading-relaxed text-muted-foreground">{intro}</p></div>
        {view !== 'feedback' && <span className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1.5 text-xs text-muted-foreground" title={t.readonly}><LockKeyhole size={13} aria-hidden="true" />{t.readOnlyLabel}</span>}
      </div>
      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
          <div className="relative w-full sm:max-w-sm"><Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label={t.search} placeholder={t.search} value={query} onChange={e => setQuery(e.target.value)} className="h-10 bg-background pl-9 shadow-none" />
          </div>
          {data && <span className="text-xs tabular-nums text-muted-foreground">{t.all} {total}</span>}
        </div>
        {loading && <p role="status" className="px-4 py-12 text-center text-sm text-muted-foreground">{t.loading}</p>}
        {error && <div role="alert" className="space-y-4 px-4 py-10 text-center"><p className="text-sm">{t.error}</p><Button variant="outline" onClick={() => setAttempt(n => n + 1)}>{t.retry}</Button></div>}
        {data && (!total ? <div className="flex flex-col items-center gap-3 px-4 py-14"><Inbox size={24} aria-hidden="true" className="text-muted-foreground" /><p className="text-sm text-muted-foreground">{t.empty}</p></div> : <div role="region" aria-label={`${t[view]} · ${t.tableHint}`} tabIndex={0} className="overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring">
          <table className="w-full min-w-[580px]"><caption className="sr-only">{t[view]}</caption>
            <thead className="border-b bg-muted/25 text-muted-foreground"><tr><th scope="col" className="w-[44%] px-4 py-3 text-left text-xs font-medium">{t.name}</th>
              {view === 'experiments' && <th scope="col" className="min-w-36 px-4 py-3 text-left text-xs font-medium">{t.project}</th>}
              {view !== 'projects' && <th scope="col" className="px-4 py-3 text-left text-xs font-medium">{t.status}</th>}<th scope="col" className="px-4 py-3 text-left text-xs font-medium">{t.created}</th></tr></thead>
            <tbody className="divide-y">
              {view === 'projects' && projects.map(p => <tr key={p.id} className="hover:bg-muted/25"><th scope="row" className={`${cell} max-w-xs font-medium`}><span className="flex items-center gap-3"><FolderOpen size={17} aria-hidden="true" className="shrink-0 text-muted-foreground" /><span className="break-words">{p.name}</span></span></th><td className={`${cell} whitespace-nowrap tabular-nums text-muted-foreground`}>{p.created_at.slice(0, 10)}</td></tr>)}
              {view === 'experiments' && experiments.map(e => <tr key={e.id} className="hover:bg-muted/25"><th scope="row" className={`${cell} max-w-xs font-medium`}><span className="flex items-center gap-3"><RowIcon size={17} aria-hidden="true" className="shrink-0 text-muted-foreground" /><span className="break-words">{e.name}</span></span></th><td className={`${cell} max-w-xs break-words text-muted-foreground`}>{projectName(e)}</td><td className={cell}><StatusBadge status={e.status} lang={lang} /></td><td className={`${cell} whitespace-nowrap tabular-nums text-muted-foreground`}>{e.created_at.slice(0, 10)}</td></tr>)}
              {view === 'feedback' && feedback.map(r => <tr key={r.id} className="hover:bg-muted/25"><th scope="row" className={`${cell} max-w-xs font-medium`}><Link className="flex items-center gap-3 rounded-sm underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" to={`/admin/bug-report/${encodeURIComponent(r.id)}`}><MessageSquare size={17} aria-hidden="true" className="shrink-0 text-muted-foreground" /><span className="break-words">{r.title}</span><ChevronRight size={15} aria-hidden="true" className="ml-auto shrink-0 text-muted-foreground" /></Link></th><td className={cell}><StatusBadge status={r.status} lang={lang} /></td><td className={`${cell} whitespace-nowrap tabular-nums text-muted-foreground`}>{r.created_at.slice(0, 10)}</td></tr>)}
            </tbody>
          </table>
        </div>)}
      </div>
    </section>
  </div>;

}

export function AdminConsole({ lang, setLang, userLabel, onLogout, hasAccount = true }: { lang: Lang; setLang: (lang: Lang) => void; userLabel?: string; onLogout: () => Promise<void>; hasAccount?: boolean }) {
  const t = copy[lang];
  const location = useLocation();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  return <div className="min-h-screen bg-background text-foreground">
    <header className="border-b bg-card"><div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-3 px-4 py-3 md:px-8">
      <Link to="/admin" aria-label={`Iterglow · ${t.title}`} className="flex min-w-0 items-center gap-5 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><IterglowLogo lang={lang} /><span className="hidden items-center gap-2 border-l pl-5 text-sm text-muted-foreground lg:inline-flex"><ShieldCheck size={15} aria-hidden="true" />{t.title}</span></Link>
      <div className="flex shrink-0 items-center gap-1 sm:gap-2"><span className="mr-2 hidden max-w-40 truncate text-sm text-muted-foreground lg:block" title={userLabel}>{userLabel}</span>
        <Button variant="ghost" size="sm" className="min-h-10 min-w-10" onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')} aria-label={lang === 'ko' ? 'Switch to English' : '한국어로 전환'}>{lang.toUpperCase()}</Button>
        {hasAccount && <Button asChild variant="outline" className="min-h-10 gap-2 px-2.5 sm:px-3"><Link to="/projects" aria-label={t.platform} title={t.platform}><ArrowLeft size={16} aria-hidden="true" /><span className="hidden sm:inline">{t.platform}</span></Link></Button>}
        <Button variant="ghost" className="min-h-10 gap-2 px-2.5 sm:px-3" aria-label={loggingOut ? t.signingOut : t.logout} title={t.logout} disabled={loggingOut} onClick={async () => { setLoggingOut(true); setLogoutError(false); try { await onLogout(); } catch { setLogoutError(true); } finally { setLoggingOut(false); } }}><LogOut size={16} aria-hidden="true" /><span className="hidden sm:inline">{loggingOut ? t.signingOut : t.logout}</span></Button>
      </div>
    </div></header>
    <main className="mx-auto max-w-7xl space-y-4 px-4 py-6 md:px-8 md:py-10">
      {logoutError && <p role="alert" className="text-sm text-destructive">{t.logoutError}</p>}
      <Routes key={location.pathname}>
        <Route path="/" element={<Overview lang={lang} />} />
        <Route path="/bug-report/:id" element={<div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[216px_minmax(0,1fr)] md:gap-10"><OperationsNav lang={lang} view="feedback" /><BugReportDetail lang={lang} isAdmin operations /></div>} />
        <Route path="*" element={<div className="space-y-4"><p>{t.notFound}</p><Link to="/admin" className="underline">{t.title}</Link></div>} />
      </Routes>
    </main>
  </div>;
}
