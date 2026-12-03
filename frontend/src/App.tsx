import React, { lazy, Suspense, useState, useEffect, useLayoutEffect } from 'react';
import { Routes, Route, Navigate, Link, useLocation, useParams } from 'react-router-dom';
import { SdkGuidePage } from './features/docs/SdkGuidePage';
import { MainLayout } from './layouts/MainLayout';
import { AuthProvider, useAuth } from './features/auth/AuthContext';
import { ServiceIntroPage } from './features/about/ServiceIntroPage';
import { LoginPage } from './features/auth/LoginPage';
import { BugReport } from './features/dashboard/components/BugReport';
import { Experiments } from './features/dashboard/components/Experiments';
import { Projects } from './features/dashboard/components/Projects';
import { ProjectProvider } from './contexts/ProjectContext';
import { Button } from './components/ui/button';
import { operationsWorkspace, OPERATIONS_WORKSPACE_PATH } from './lib/operationsWorkspace';
import { AUTH_API_BASE_URL } from './services/http';

const AdminConsole = lazy(() => import('./features/admin/AdminConsole').then(module => ({ default: module.AdminConsole })));
const ExperimentDetail = lazy(() => import('./features/dashboard/components/ExperimentDetail').then(module => ({ default: module.ExperimentDetail })));
const FeatureFlags = lazy(() => import('./features/dashboard/components/FeatureFlags').then(module => ({ default: module.FeatureFlags })));
const ProjectSettings = lazy(() => import('./features/dashboard/components/ProjectSettings').then(module => ({ default: module.ProjectSettings })));
const ApiKeyPage = lazy(() => import('./features/dashboard/components/ApiKeyPage').then(module => ({ default: module.ApiKeyPage })));
const BugReportDetail = lazy(() => import('./features/dashboard/components/BugReportDetail').then(module => ({ default: module.BugReportDetail })));

const GitHubDashboard = lazy(() => import('./features/dashboard/components/GitHubDashboard').then(m => ({ default: m.GitHubDashboard })));
const DiscordDashboard = lazy(() => import('./features/dashboard/components/DiscordDashboard').then(m => ({ default: m.DiscordDashboard })));
const Placements = lazy(() => import('./features/dashboard/components/Placements').then(m => ({ default: m.Placements })));
const ExampleApp = lazy(() => import('./features/example/ExampleApp').then(m => ({ default: m.ExampleApp })));

function DocumentRedirect({ to, lang }: { to: string; lang: 'ko' | 'en' }) {
  useEffect(() => { window.location.replace(to); }, [to]);
  return <a href={to}>{lang === 'ko' ? '이동 중... 계속하려면 누르세요.' : 'Redirecting... Click to continue.'}</a>;
}

function OperationsFeedbackRedirect({ lang }: { lang: 'ko' | 'en' }) {
  const { id } = useParams();
  return <DocumentRedirect lang={lang} to={id ? `/admin/bug-report/${encodeURIComponent(id)}` : '/admin?view=feedback'} />;
}

class RouteErrorBoundary extends React.Component<{ lang: 'ko' | 'en'; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return <div role="alert" className="space-y-3">
        <p>{this.props.lang === 'ko' ? '화면을 불러오지 못했습니다. 새로고침 후 다시 시도하세요.' : 'Could not load this page. Refresh to try again.'}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>{this.props.lang === 'ko' ? '새로고침' : 'Refresh'}</Button>
      </div>;
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}

function AppShell() {
  const [lang, setLang] = useState<'en' | 'ko'>(() => {
    const savedLang = localStorage.getItem('lang');
    return (savedLang === 'en' || savedLang === 'ko') ? savedLang : 'ko';
  });

  const [backendStatus, setBackendStatus] = useState<string>("connecting...");
  const { state: authState, user, logout } = useAuth();
  const location = useLocation();
  const isServiceIntro = !operationsWorkspace && (location.pathname === '/' || location.pathname === '/about' || location.pathname === '/about/');

  const isSdkGuide = !operationsWorkspace && (location.pathname === '/docs/sdk' || location.pathname === '/docs/sdk/');

  useEffect(() => {
    if (isServiceIntro || isSdkGuide) return;
    const apiBaseUrl = AUTH_API_BASE_URL;

    fetch(`${apiBaseUrl}/status/`)
      .then(res => res.json())
      .then(data => setBackendStatus(data.status === 'connected' ? 'Online' : 'Error'))
      .catch(() => setBackendStatus('Offline'));
  }, [isServiceIntro, isSdkGuide]);

  useEffect(() => {
    localStorage.setItem('lang', lang);
  }, [lang]);

  useLayoutEffect(() => {
    document.documentElement.classList.remove('dark');
    document.documentElement.style.colorScheme = 'light';
  }, []);

  if (isServiceIntro) {
    if (location.pathname !== '/') {
      return <Navigate to={{ pathname: '/', search: location.search, hash: location.hash }} replace state={location.state} />;
    }
    return <ServiceIntroPage lang={lang} setLang={setLang} authenticated={authState === 'authenticated'} />;
  }

  if (isSdkGuide) {
    return <SdkGuidePage lang={lang} setLang={setLang} />;
  }

  if (authState === 'loading') {
    return (
      <main className="min-h-screen bg-background text-foreground flex items-center justify-center">
        <div className="text-sm font-medium text-muted-foreground">{lang === 'ko' ? '불러오는 중...' : 'Loading...'}</div>
      </main>
    );
  }

  if (!operationsWorkspace && location.pathname === '/login') {
    return <LoginPage lang={lang} setLang={setLang} />;
  }

  if (authState === 'anonymous') {
    if (operationsWorkspace) return <DocumentRedirect lang={lang} to={`/login?return_to=${encodeURIComponent(OPERATIONS_WORKSPACE_PATH + location.pathname + location.search + location.hash)}`} />;
    return (
      <Routes>
        <Route path="/login" element={<LoginPage lang={lang} setLang={setLang} />} />
        <Route path="*" element={<Navigate to="/login" replace state={{ from: location }} />} />
      </Routes>
    );
  }

  const isOperator = user?.is_admin === true;
  if (operationsWorkspace && !isOperator) {
    return <main className="min-h-screen space-y-4 p-8">
      <h1 className="text-2xl font-bold">{lang === 'ko' ? '관리자만 접근할 수 있습니다.' : 'Administrator access required.'}</h1>
      <Button asChild variant="outline"><a href="/projects">{lang === 'ko' ? '플랫폼으로 돌아가기' : 'Back to platform'}</a></Button>
    </main>;
  }
  if (!operationsWorkspace && (location.pathname === '/admin' || location.pathname.startsWith('/admin/'))) {
    if (!isOperator) {
      return <main className="min-h-screen space-y-4 p-8">
        <h1 className="text-2xl font-bold">{lang === 'ko' ? '관리자만 접근할 수 있습니다.' : 'Administrator access required.'}</h1>
        <Button asChild variant="outline"><Link to="/projects">{lang === 'ko' ? '플랫폼으로 돌아가기' : 'Back to platform'}</Link></Button>
      </main>;
    }
    return <RouteErrorBoundary key={user?.account_id || user?.username} lang={lang}>
      <Suspense fallback={<p role="status">{lang === 'ko' ? '운영 화면을 불러오는 중...' : 'Loading operations...'}</p>}>
        <Routes><Route path="/admin/*" element={<AdminConsole
          key={user?.account_id || user?.username}
          lang={lang} setLang={setLang}
          userLabel={user?.display_name || user?.email || user?.username}
          onLogout={logout} hasAccount={!!user?.account_id}
        />} /></Routes>
      </Suspense>
    </RouteErrorBoundary>;
  }
  if (!operationsWorkspace && isOperator && !user?.account_id) return <Navigate to="/admin" replace />;

  return (
    <ProjectProvider key={user?.account_id || user?.username}>
      <MainLayout
        lang={lang}
        setLang={setLang}
        backendStatus={backendStatus}
        userLabel={user?.display_name || user?.email || user?.username}
        userEmail={user?.email}
        accountId={user?.account_id}
        isAdmin={operationsWorkspace}
        showAdminLink={isOperator}
        operations={operationsWorkspace}
        onLogout={logout}
      >
        <RouteErrorBoundary key={location.pathname} lang={lang}>
        <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">{lang === 'ko' ? '화면을 불러오는 중...' : 'Loading page...'}</p>}>
        <Routes>
          <Route path="/login" element={<Navigate to="/experiments" replace />} />
          <Route path="/dashboard" element={<Navigate to="/experiments" replace />} />
          <Route path="/community" element={<Navigate to="/experiments" replace />} />
          <Route path="/experiments" element={<Experiments lang={lang} isAdmin={operationsWorkspace} />} />
          <Route path="/experiments/:id" element={<ExperimentDetail key={location.pathname} lang={lang} isAdmin={operationsWorkspace} />} />
          <Route path="/metrics" element={<Navigate to="/metrics/github" replace />} />
          <Route path="/metrics/github" element={operationsWorkspace ? <GitHubDashboard lang={lang} /> : <Navigate to={isOperator ? "/admin" : "/projects"} replace />} />
          <Route path="/metrics/discord" element={operationsWorkspace ? <DiscordDashboard lang={lang} /> : <Navigate to={isOperator ? "/admin" : "/projects"} replace />} />
          <Route path="/bug-report" element={operationsWorkspace ? <DocumentRedirect lang={lang} to="/admin?view=feedback" /> : <BugReport lang={lang} />} />
          <Route path="/bug-report/:id" element={operationsWorkspace ? <OperationsFeedbackRedirect lang={lang} /> : <BugReportDetail lang={lang} isAdmin={false} />} />
          <Route path="/feature-flags" element={<FeatureFlags lang={lang} isAdmin={operationsWorkspace} />} />
          <Route path="/placements" element={operationsWorkspace ? <Placements lang={lang} /> : <Navigate to={isOperator ? "/admin" : "/projects"} replace />} />
          <Route path="/projects" element={<Projects lang={lang} />} />
          <Route path="/project-settings" element={<ProjectSettings lang={lang} />} />
          <Route path="/api-key" element={<ApiKeyPage lang={lang} />} />
          <Route path="/example/*" element={operationsWorkspace ? <ExampleApp lang={lang} /> : <Navigate to={isOperator ? "/admin" : "/projects"} replace />} />
          <Route path="*" element={<Navigate to="/projects" replace />} />
        </Routes>
        </Suspense>
        </RouteErrorBoundary>
      </MainLayout>
    </ProjectProvider>
  );
}
