import { useEffect, useState } from 'react';
import { Link, Route, Routes, useSearchParams, useLocation } from 'react-router-dom';
import { ShieldCheck, LogOut } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Badge } from '../../components/ui/badge';
import { adminApi, adminFeedbackApi, type Project, type Experiment, type BugReport } from '../../services/api';
import { BugReportDetail } from '../dashboard/components/BugReportDetail';

const copy = {
  ko: { title: '운영 관리', intro: '전체 프로젝트와 실험을 조회하고 버그·건의를 처리합니다.', platform: '플랫폼으로 돌아가기',
    projects: '프로젝트', experiments: '실험', feedback: '버그·건의', search: '이름·내용 검색', loading: '운영 데이터를 불러오는 중...',
    error: '운영 데이터를 불러오지 못했습니다.', retry: '다시 시도', empty: '표시할 항목이 없습니다.', name: '이름', project: '프로젝트',
    status: '상태', created: '생성일', readonly: '전체 목록은 조회 전용입니다. 프로젝트 작업은 일반 플랫폼에서 진행하세요.',
    draft: '초안', running: '실행 중', paused: '일시 중지', completed: '완료', archived: '보관',
    reported: '접수', in_progress: '확인 중', resolved: '완료', logout: '로그아웃', signingOut: '로그아웃 중...',
    logoutError: '로그아웃하지 못했습니다. 다시 시도해 주세요.', unknownProject: '프로젝트 미지정', notFound: '운영 화면을 찾을 수 없습니다.' },
  en: { title: 'Operations', intro: 'Review all projects and experiments, and manage feedback.', platform: 'Back to platform',
    projects: 'Projects', experiments: 'Experiments', feedback: 'Bugs & suggestions', search: 'Search names and details', loading: 'Loading operations data...',
    error: 'Could not load operations data.', retry: 'Retry', empty: 'No items to display.', name: 'Name', project: 'Project',
    status: 'Status', created: 'Created', readonly: 'These global lists are read-only. Use the platform for project work.',
    draft: 'Draft', running: 'Running', paused: 'Paused', completed: 'Completed', archived: 'Archived',
    reported: 'Received', in_progress: 'In review', resolved: 'Done', logout: 'Sign out', signingOut: 'Signing out...',
    logoutError: 'Sign out failed. Please try again.', unknownProject: 'No project assigned', notFound: 'Operations page not found.' },
};

type Lang = 'ko' | 'en';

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
  const cell = 'px-4 py-3 text-left text-sm';
  return <section className="space-y-6">
    <div className="space-y-2"><h1 className="text-2xl font-bold md:text-3xl">{t.title}</h1><p className="text-sm text-muted-foreground">{t.intro}</p></div>
    <nav aria-label={t.title} className="flex flex-wrap gap-2 border-b pb-3">
      {(['experiments', 'projects', 'feedback'] as const).map(key => <Button key={key} asChild variant={view === key ? 'default' : 'ghost'}>
        <Link to={`/admin?view=${key}`} aria-current={view === key ? 'page' : undefined}>{t[key]}{data ? ` (${data[key].length})` : ''}</Link>
      </Button>)}
    </nav>
    <Input aria-label={t.search} placeholder={t.search} value={query} onChange={e => setQuery(e.target.value)} className="max-w-md" />
    {loading && <p role="status" className="text-sm text-muted-foreground">{t.loading}</p>}
    {error && <div role="alert" className="space-y-3"><p>{t.error}</p><Button variant="outline" onClick={() => setAttempt(n => n + 1)}>{t.retry}</Button></div>}
    {data && <>
      {view !== 'feedback' && <p className="text-sm text-muted-foreground">{t.readonly}</p>}
      {!total ? <p className="py-8 text-sm text-muted-foreground">{t.empty}</p> : <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[480px]"><caption className="sr-only">{t[view]}</caption>
          <thead className="border-b bg-muted/40"><tr><th className={cell}>{t.name}</th>
            {view === 'experiments' && <th className={cell}>{t.project}</th>}
            {view !== 'projects' && <th className={cell}>{t.status}</th>}<th className={cell}>{t.created}</th></tr></thead>
          <tbody className="divide-y">
            {view === 'projects' && projects.map(p => <tr key={p.id}><td className={`${cell} max-w-xs break-words font-medium`}>{p.name}</td><td className={`${cell} whitespace-nowrap tabular-nums`}>{p.created_at.slice(0, 10)}</td></tr>)}
            {view === 'experiments' && experiments.map(e => <tr key={e.id}><td className={`${cell} max-w-xs break-words font-medium`}>{e.name}</td><td className={`${cell} max-w-xs break-words`}>{projectName(e)}</td><td className={cell}><Badge variant="secondary">{t[e.status]}</Badge></td><td className={`${cell} whitespace-nowrap tabular-nums`}>{e.created_at.slice(0, 10)}</td></tr>)}
            {view === 'feedback' && feedback.map(r => <tr key={r.id}><td className={`${cell} max-w-xs break-words`}><Link className="font-medium underline underline-offset-4" to={`/admin/bug-report/${encodeURIComponent(r.id)}`}>{r.title}</Link></td><td className={cell}><Badge variant="secondary">{t[r.status]}</Badge></td><td className={`${cell} whitespace-nowrap tabular-nums`}>{r.created_at.slice(0, 10)}</td></tr>)}
          </tbody>
        </table>
      </div>}
    </>}
  </section>;
}

export function AdminConsole({ lang, setLang, userLabel, onLogout, hasAccount = true }: { lang: Lang; setLang: (lang: Lang) => void; userLabel?: string; onLogout: () => Promise<void>; hasAccount?: boolean }) {
  const t = copy[lang];
  const location = useLocation();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  return <div className="min-h-screen bg-background text-foreground">
    <header className="border-b bg-card"><div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-4 md:px-8">
      <ShieldCheck size={20} aria-hidden="true" /><span className="font-semibold">Iterglow · {t.title}</span>
      <div className="ml-auto flex flex-wrap items-center gap-2"><span className="max-w-40 truncate text-sm text-muted-foreground" title={userLabel}>{userLabel}</span>
        <Button variant="ghost" onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')} aria-label={lang === 'ko' ? 'Switch to English' : '한국어로 전환'}>{lang.toUpperCase()}</Button>
        {hasAccount && <Button asChild variant="outline"><Link to="/projects">{t.platform}</Link></Button>}
        <Button variant="ghost" disabled={loggingOut} onClick={async () => { setLoggingOut(true); setLogoutError(false); try { await onLogout(); } catch { setLogoutError(true); } finally { setLoggingOut(false); } }}><LogOut size={16} aria-hidden="true" className="mr-2" />{loggingOut ? t.signingOut : t.logout}</Button>
      </div>
    </div></header>
    <main className="mx-auto max-w-7xl space-y-4 px-4 py-6 md:px-8 md:py-8">
      {logoutError && <p role="alert" className="text-sm text-destructive">{t.logoutError}</p>}
      <Routes key={location.pathname}>
        <Route path="/" element={<Overview lang={lang} />} />
        <Route path="/bug-report/:id" element={<BugReportDetail lang={lang} isAdmin operations />} />
        <Route path="*" element={<div className="space-y-4"><p>{t.notFound}</p><Link to="/admin" className="underline">{t.title}</Link></div>} />
      </Routes>
    </main>
  </div>;
}
