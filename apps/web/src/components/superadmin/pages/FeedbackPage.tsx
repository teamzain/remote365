import React, { useEffect, useMemo, useState } from 'react';
import { Search, Star } from 'lucide-react';
import api from '../../../lib/api';
import { useSort, SortTh } from '../sortTable';
import { usePageSize, PageSizeSelect } from '../pageSize';

/**
 * Super Admin -> Feedback. Ratings and comments people send from the desktop
 * app (Feedback window) and the mobile app (Settings > Feedback). Kept apart
 * from Support Tickets: feedback is read, not answered as a case.
 *   GET   /api/admin/support/feedback
 *   PATCH /api/admin/support/feedback/:id   { status: 'New' | 'Seen' }
 *   POST  /api/admin/support/feedback/seen  (marks every New item Seen)
 */

type Status = 'New' | 'Seen';
type Row = {
  id: string; rating: number; comment: string; source: string; page: string | null; appVersion: string | null;
  status: Status; createdAt: string;
  user: { id: string | null; name: string | null; email: string } | null;
  customer: { id: string; name: string } | null;
};
type Resp = { feedback?: Row[]; byStatus?: Record<string, number>; average?: number | null; total?: number };

const fmt = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const errText = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
const SOURCE: Record<string, string> = { desktop: 'Desktop app', mobile: 'Mobile app' };

const Stars: React.FC<{ n: number }> = ({ n }) =>
  n > 0 ? (
    <span className="inline-flex items-center gap-0.5" aria-label={`${n} out of 5`} title={`${n} out of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} size={14} className={i <= n ? 'fill-[#FF8A00] text-[#FF8A00]' : 'text-[rgba(17,19,21,0.2)]'} />
      ))}
    </span>
  ) : (
    <span className="text-xs text-[rgba(17,19,21,0.5)]">No rating</span>
  );

type SortKey = 'rating' | 'customer' | 'source' | 'status' | 'created';
type RatingFilter = 'all' | 'low' | 'high' | 'none';
const RATING_FILTERS: Record<RatingFilter, string> = { all: 'All ratings', low: '1 to 2 stars', high: '4 to 5 stars', none: 'No rating' };
const ratingMatch = (f: RatingFilter, n: number) =>
  f === 'all' || (f === 'low' && n >= 1 && n <= 2) || (f === 'high' && n >= 4) || (f === 'none' && n === 0);

const FeedbackPage: React.FC = () => {
  const [rows, setRows] = useState<Row[]>([]);
  const [average, setAverage] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Status | 'All'>('New');
  const [rating, setRating] = useState<RatingFilter>('all');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(1);
  const [PAGE_SIZE, setPageSize] = usePageSize('feedback');

  const load = () => {
    setLoading(true);
    api.get('/api/admin/support/feedback')
      .then(({ data }: { data: Resp }) => { setRows(data?.feedback || []); setAverage(data?.average ?? null); setError(null); })
      .catch((e: unknown) => setError(errText(e, 'Could not load feedback.')))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const setStatus = async (id: string, status: Status) => {
    setBusy(true);
    try {
      await api.patch(`/api/admin/support/feedback/${id}`, { status });
      setRows((rs) => rs.map((r) => (r.id === id ? { ...r, status } : r)));
    } catch (e) { setError(errText(e, 'Could not change the status.')); }
    finally { setBusy(false); }
  };
  const markAllSeen = async () => {
    setBusy(true);
    try {
      await api.post('/api/admin/support/feedback/seen');
      setRows((rs) => rs.map((r) => ({ ...r, status: 'Seen' })));
    } catch (e) { setError(errText(e, 'Could not mark the feedback as seen.')); }
    finally { setBusy(false); }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) =>
      (filter === 'All' || r.status === filter) && ratingMatch(rating, r.rating) &&
      (!q || [r.comment, r.user?.email, r.user?.name, r.customer?.name, r.appVersion].some((v) => String(v || '').toLowerCase().includes(q))));
  }, [rows, filter, rating, query]);

  const { sorted, sort, toggle } = useSort<Row, SortKey>(filtered, {
    rating: (r) => r.rating,
    customer: (r) => r.customer?.name || r.user?.email || '',
    source: (r) => r.source,
    status: (r) => (r.status === 'New' ? 0 : 1),
    created: (r) => new Date(r.createdAt).getTime(),
  });
  useEffect(() => { setPage(1); }, [filter, rating, query, sort, PAGE_SIZE]);
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const pageRows = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const counts = { New: rows.filter((r) => r.status === 'New').length, Seen: rows.filter((r) => r.status === 'Seen').length, All: rows.length };
  const rated = rows.filter((r) => r.rating > 0).length;
  const tabs: (Status | 'All')[] = ['New', 'Seen', 'All'];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-black">Feedback</h1>
          <p className="mt-1 text-sm text-black/70">Ratings and comments sent from the desktop and mobile apps. Support cases are under Support Tickets.</p>
        </div>
        {!loading && rows.length > 0 && (
          <p className="text-sm text-[#111315]">
            {average !== null ? <><span className="font-semibold">{average.toFixed(1)}</span> out of 5 from {rated} rating{rated === 1 ? '' : 's'}</> : 'No ratings yet'}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Filter by status">
          {tabs.map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={filter === s}
              onClick={() => setFilter(s)}
              className={`inline-flex h-9 items-center gap-2 rounded-full border px-4 text-sm font-medium ${filter === s ? 'border-[#FF8A00] bg-[#FFF6ED] text-[#C4320A]' : 'border-[rgba(26,29,33,0.3)] bg-white text-[#111315] hover:bg-[#F3F4F6]'}`}
            >
              {s} <span className="text-xs opacity-70">{counts[s]}</span>
            </button>
          ))}
          {counts.New > 0 && (
            <button onClick={markAllSeen} disabled={busy} className="ml-1 h-9 rounded-[4px] border border-[rgba(26,29,33,0.3)] bg-white px-3 text-sm font-medium text-[#111315] hover:bg-[#F3F4F6] disabled:opacity-40">
              Mark all as seen
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <select value={rating} onChange={(e) => setRating(e.target.value as RatingFilter)} aria-label="Filter by rating" className="h-10 rounded-[4px] border border-[rgba(26,29,33,0.3)] bg-white px-3 text-sm">
            {(Object.keys(RATING_FILTERS) as RatingFilter[]).map((k) => <option key={k} value={k}>{RATING_FILTERS[k]}</option>)}
          </select>
          <label className="relative">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[rgba(17,19,21,0.4)]" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search comment, customer, email" aria-label="Search feedback" className="h-10 w-[280px] rounded-[4px] border border-[rgba(26,29,33,0.3)] bg-white pl-9 pr-3 text-sm outline-none focus:border-[#FF8A00]" />
          </label>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[rgba(26,29,33,0.3)]">
        <table className="w-full min-w-[900px] border-collapse text-left">
          <thead>
            <tr className="h-11 bg-[#F3F4F6]">
              <SortTh label="Rating" sortKey="rating" sort={sort} onSort={toggle} />
              <th className="px-6 text-sm font-medium text-[#111315]">Comment</th>
              <SortTh label="Customer" sortKey="customer" sort={sort} onSort={toggle} />
              <SortTh label="App" sortKey="source" sort={sort} onSort={toggle} />
              <SortTh label="Received" sortKey="created" sort={sort} onSort={toggle} />
              <SortTh label="Status" sortKey="status" sort={sort} onSort={toggle} />
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={6} className="px-6 py-12 text-center text-sm text-[rgba(17,19,21,0.5)]">Loading…</td></tr>}
            {!loading && error && <tr><td colSpan={6} className="px-6 py-12 text-center text-sm text-[#D92D20]">{error}</td></tr>}
            {!loading && !error && sorted.length === 0 && (
              <tr><td colSpan={6} className="px-6 py-12 text-center text-sm text-[rgba(17,19,21,0.5)]">
                {rows.length === 0 ? 'No feedback yet. Ratings and comments from the apps appear here.' : filter === 'New' && counts.New === 0 ? 'Nothing new. Everything has been seen.' : 'No feedback matches.'}
              </td></tr>
            )}
            {!loading && !error && pageRows.map((r) => {
              const open = openId === r.id;
              return (
                <tr key={r.id} className={`border-t border-[rgba(26,29,33,0.3)] align-top ${r.status === 'New' ? 'bg-white' : 'bg-[#FCFCFD]'}`}>
                  <td className="px-6 py-4"><Stars n={r.rating} /></td>
                  <td className="max-w-[380px] px-6 py-4">
                    {r.comment ? (
                      <button type="button" onClick={() => setOpenId(open ? null : r.id)} aria-expanded={open} className="text-left text-sm leading-6 text-[#111315] hover:text-[#C4320A]">
                        <span className={open ? 'whitespace-pre-wrap' : 'line-clamp-2'}>{r.comment}</span>
                      </button>
                    ) : <span className="text-sm text-[rgba(17,19,21,0.45)]">No comment</span>}
                    {open && r.page && <p className="mt-1 text-xs text-[rgba(17,19,21,0.55)]">Sent from {r.page}</p>}
                  </td>
                  <td className="px-6 py-4"><p className="text-sm text-[#111315]">{r.customer?.name || '—'}</p><p className="text-xs text-[rgba(17,19,21,0.55)]">{r.user?.email || 'Account deleted'}</p></td>
                  <td className="px-6 py-4"><p className="text-sm text-[#111315]">{SOURCE[r.source] || r.source}</p>{r.appVersion && <p className="text-xs text-[rgba(17,19,21,0.55)]">Version {r.appVersion}</p>}</td>
                  <td className="px-6 py-4 text-sm text-[#111315]">{fmt(r.createdAt)}</td>
                  <td className="px-6 py-4">
                    {r.status === 'New' ? (
                      <button onClick={() => setStatus(r.id, 'Seen')} disabled={busy} className="inline-flex h-7 items-center rounded-full bg-[#FFF6ED] px-3 text-xs font-medium text-[#C4320A] hover:bg-[#FFE7CC] disabled:opacity-50" title="Mark as seen">Mark as seen</button>
                    ) : (
                      <button onClick={() => setStatus(r.id, 'New')} disabled={busy} className="inline-flex h-7 items-center rounded-full bg-[#F2F4F7] px-3 text-xs font-medium text-[#344054] hover:bg-[#E4E7EC] disabled:opacity-50" title="Mark as new again">Seen</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {!loading && !error && sorted.length > 0 && (
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1} className="inline-flex h-9 items-center rounded-[4px] border border-[rgba(26,29,33,0.3)] bg-white px-4 text-sm font-medium text-[#111315] hover:bg-[#F3F4F6] disabled:cursor-not-allowed disabled:opacity-40">Previous</button>
            <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages} className="inline-flex h-9 items-center rounded-[4px] border border-[rgba(26,29,33,0.3)] bg-white px-4 text-sm font-medium text-[#111315] hover:bg-[#F3F4F6] disabled:cursor-not-allowed disabled:opacity-40">Next</button>
          </div>
          <div className="flex items-center gap-4"><PageSizeSelect value={PAGE_SIZE} onChange={setPageSize} /><span className="text-sm text-[rgba(17,19,21,0.6)]">Page {page} of {totalPages}</span></div>
        </div>
      )}
    </div>
  );
};

export default FeedbackPage;
