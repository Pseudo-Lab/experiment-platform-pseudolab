import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '../../components/ui/button';
import type { AdminOverview } from '../../services/api';

const metrics = ['cumulative_accounts', 'projects', 'experiments'] as const;
const copy = {
  ko: { title: '일별 추이', metricChoice: '그래프에 표시할 지표', cumulative_accounts: '누적 가입자', projects: '새 프로젝트', experiments: '새 실험', table: '일별 수치 보기', date: '날짜', noUsers: '등록된 가입자가 없습니다.', empty: '이 기간에는 신규 기록이 없습니다.' },
  en: { title: 'Daily trends', metricChoice: 'Chart metric', cumulative_accounts: 'Total users', projects: 'New projects', experiments: 'New experiments', table: 'View daily counts', date: 'Date', noUsers: 'No registered users.', empty: 'No new records in this period.' },
};

export function UsageTrend({ daily, lang }: { daily: AdminOverview['daily']; lang: 'ko' | 'en' }) {
  const t = copy[lang];
  const [metric, setMetric] = useState<typeof metrics[number]>('cumulative_accounts');
  const tooltipTrigger = window.matchMedia?.('(hover: none)').matches ? 'click' : 'hover';
  const axisNumbers = new Intl.NumberFormat(lang, { notation: 'compact' });
  const max = Math.max(1, ...daily.map(day => day[metric]));
  return <section aria-labelledby="usage-trend-title" className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="usage-trend-title" className="text-lg font-semibold">{t.title}</h2>
        <p className="mt-1 text-xs tabular-nums text-muted-foreground">{daily[0]?.date} – {daily[daily.length - 1]?.date} (KST)</p>
      </div>
      <div role="group" aria-label={t.metricChoice} className="flex max-w-full flex-wrap gap-1 rounded-lg bg-muted p-1">
        {metrics.map(key => <Button key={key} type="button" variant="ghost" size="sm" aria-pressed={metric === key}
          onClick={() => setMetric(key)} className="h-auto min-h-11 whitespace-normal px-2 sm:px-3 aria-pressed:bg-card aria-pressed:shadow-sm">{t[key]}</Button>)}
      </div>
    </div>
    <div className="h-52 w-full min-w-0 sm:h-64">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={daily} accessibilityLayer title={t[metric]} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
          <CartesianGrid vertical={false} syncWithTicks stroke="hsl(var(--border))" strokeDasharray="3 4" />
          <XAxis dataKey="date" padding={{ left: 5, right: 5 }} tickFormatter={date => date.slice(5).replace('-', '/')} minTickGap={26} tickMargin={8} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }} />
          <YAxis padding={{ top: 4, bottom: 4 }} allowDecimals={false} domain={[0, max]} width={48} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }} tickFormatter={n => axisNumbers.format(n)} />
          <Tooltip trigger={tooltipTrigger} isAnimationActive={false} cursor={{ stroke: 'hsl(var(--muted-foreground))', strokeDasharray: '3 4' }} formatter={value => [Number(value).toLocaleString(lang), t[metric]]} />
          <Line type="monotoneX" dataKey={metric} name={t[metric]} stroke="hsl(var(--ring))" strokeWidth={2}
            dot={{ r: 2, strokeWidth: 0, fill: 'hsl(var(--ring))' }} activeDot={{ r: 4 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
    {!daily.some(day => day[metric] > 0) && <p role="status" className="text-sm text-muted-foreground">{metric === 'cumulative_accounts' ? t.noUsers : t.empty}</p>}
    <details className="border-t pt-2">
      <summary className="w-fit min-h-11 cursor-pointer rounded-sm py-2.5 text-sm font-medium">{t.table}</summary>
      <div className="overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <caption className="sr-only">{t[metric]} (KST)</caption>
          <thead><tr className="border-b text-muted-foreground"><th scope="col" className="py-2 text-left">{t.date} (KST)</th><th scope="col" className="text-right">{t[metric]}</th></tr></thead>
          <tbody>{daily.map(day => <tr key={day.date} className="border-b last:border-0"><th scope="row" className="whitespace-nowrap py-1.5 pr-2 text-left font-normal">{day.date}</th><td className="text-right">{day[metric].toLocaleString(lang)}</td></tr>)}</tbody>
        </table>
      </div>
    </details>
  </section>;
}
