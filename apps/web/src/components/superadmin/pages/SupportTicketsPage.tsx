import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Search, Send } from 'lucide-react';
import api from '../../../lib/api';
import { useSort, SortTh } from '../sortTable';
import { usePageSize, PageSizeSelect } from '../pageSize';

/**
 * Super Admin -> Support Tickets. Cases customers open under Help in the app
 * and on the web. The list covers every customer; opening one shows the
 * conversation, the status control and a reply box. A reply is stored on the
 * case (the customer sees it under Help) and emailed to them.
 *   GET   /api/admin/support/tickets
 *   GET   /api/admin/support/tickets/:id
 *   PATCH /api/admin/support/tickets/:id          { status }
 *   POST  /api/admin/support/tickets/:id/replies  { body, status? }
 */

type Status = 'Open' | 'In Review' | 'Closed';
const STATUSES: Status[] = ['Open', 'In Review', 'Closed'];

type Row = {
  id: string; displayId: string; subject: string; category: string; status: Status;
  createdAt: string; updatedAt: string;
  user: { id: string; name: string | null; email: string } | null;
  customer: { id: string; name: string } | null;
  replies: number; lastReplyAt: string | null; lastReplyFromAdmin: boolean | null;
};
type Msg = { id: string; authorName: string; fromAdmin: boolean; body: string; createdAt: string };
type Detail = {
  id: string; displayId: string; subject: string; category: string; description: string; status: Status;
  createdAt: string; user: { name: string | null; email: string } | null; customer: { name: string } | null; messages: Msg[];
};

const statusCls: Record<string, string> = {
  Open: 'bg-[#FFF6ED] text-[#C4320A]',
  'In Review': 'bg-[#EFF8FF] text-[#175CD3]',
  Closed: 'bg-[#F2F4F7] text-[#344054]',
};
const fmt = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const errText = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;

const StatusBadge: React.FC<{ s: string }> = ({ s }) => (
  <span className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-medium ${statusCls[s] || statusCls.Closed}`}>{s}</span>
);

/* ------------------------------------------------------------------ */

const TicketView: React.FC<{ id: string; onBack: () => void; onChanged: () => void }> = ({ id, onBack, onChanged }) => {
  const [t, setT] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => {
    setLoading(true);
    api.get(`/api/admin/support/tickets/${id}`)
      .then(({ data }: { data: Detail }) => { setT(data); setError(null); })
      .catch((e: unknown) => setError(errText(e, 'Could not load this case.')))
      .finally(() => setLoading(false));
  };
  useEffect(load, [id]);

  const setStatus = async (status: Status) => {
    setBusy(true); setError(null); setNotice(null);
    try { await api.patch(`/api/admin/support/tickets/${id}`, { status }); setNotice(`Status changed to ${status}.`); load(); onChanged(); }
    catch (e) { setError(errText(e, 'Could not change the status.')); }
    finally { setBusy(false); }
  };
  const send = async (closeAfter: boolean) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const { data } = await api.post(`/api/admin/support/tickets/${id}/replies`, { body, ...(closeAfter ? { status: 'Closed' } : {}) });
      setBody('');
      setNotice(data?.emailed ? 'Reply sent and emailed to the customer.' : 'Reply saved. The customer sees it under Help (email is not set up, so no email went out).');
      load(); onChanged();
    } catch (e) { setError(errText(e, 'Could not send the reply.')); }
    finally { setBusy(false); }
  };

  return (
    <div className="flex flex-col gap-6">
      <button onClick={onBack} className="inline-flex w-fit items-center gap-2 text-sm font-medium text-[#111315] hover:text-[#FF8A00]"><ArrowLeft size={16} /> All tickets</button>
      {loading && !t && <p className="text-sm text-[rgba(17,19,21,0.5)]">Loading…</p>}
      {t && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm text-[rgba(17,19,21,0.6)]">{t.displayId} · {t.category}</p>
              <h1 className="mt-1 text-lg font-semibold text-black">{t.subject}</h1>
              <p className="mt-1 text-sm text-[rgba(17,19,21,0.7)]">
                {t.user ? `${t.user.name || t.user.email} (${t.user.email})` : 'Unknown user'}{t.customer ? `, ${t.customer.name}` : ''} · opened {fmt(t.createdAt)}
              </p>
            </div>
            <label className="flex items-center gap-2 text-sm text-[#111315]">
              Status
              <select value={t.status} onChange={(e) => setStatus(e.target.value as Status)} disabled={busy} className="h-10 rounded-[4px] border border-[rgba(26,29,33,0.3)] bg-white px-3 text-sm">
                {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </div>

          <ol className="flex flex-col gap-3">
            <li className="rounded-xl border border-[rgba(26,29,33,0.2)] bg-white p-5">
              <p className="text-xs text-[rgba(17,19,21,0.6)]">{t.user?.name || t.user?.email || 'Customer'} · {fmt(t.createdAt)}</p>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[#111315]">{t.description}</p>
            </li>
            {t.messages.map((m) => (
              <li key={m.id} className={`rounded-xl border p-5 ${m.fromAdmin ? 'ml-8 border-[#FFD497] bg-[#FFFAF2]' : 'border-[rgba(26,29,33,0.2)] bg-white'}`}>
                <p className="text-xs text-[rgba(17,19,21,0.6)]">{m.fromAdmin ? `${m.authorName} (Remote365 support)` : m.authorName} · {fmt(m.createdAt)}</p>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[#111315]">{m.body}</p>
              </li>
            ))}
          </ol>

          <div className="flex flex-col gap-3 rounded-xl border border-[rgba(26,29,33,0.2)] bg-white p-5">
            <label htmlFor="ticket-reply" className="text-sm font-medium text-[#111315]">Reply to the customer</label>
            <textarea
              id="ticket-reply"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={5}
              maxLength={10000}
              placeholder="Write your reply"
              className="w-full rounded-[4px] border border-[rgba(26,29,33,0.3)] px-4 py-3 text-sm text-[#111315] outline-none focus:border-[#FF8A00]"
            />
            <div className="flex flex-wrap items-center justify-end gap-3">
              <button onClick={() => send(true)} disabled={busy || !body.trim()} className="h-10 rounded-[4px] border border-[rgba(26,29,33,0.3)] bg-white px-4 text-sm font-medium text-[#111315] hover:bg-[#F3F4F6] disabled:opacity-40">Send and close</button>
              <button onClick={() => send(false)} disabled={busy || !body.trim()} className="inline-flex h-10 items-center gap-2 rounded-[4px] bg-gradient-to-r from-[#FF8A00] to-[#FFB347] px-5 text-sm font-medium text-white hover:opacity-95 disabled:opacity-40"><Send size={15} /> {busy ? 'Sending…' : 'Send reply'}</button>
            </div>
          </div>
        </>
      )}
      {notice && <p className="rounded-lg bg-[#ECFDF3] px-4 py-2 text-sm text-[#039855]">{notice}</p>}
      {error && <p className="rounded-lg bg-[#FEF3F2] px-4 py-2 text-sm text-[#D92D20]">{error}</p>}
    </div>
  );
};

/* ------------------------------------------------------------------ */

type SortKey = 'id' | 'subject' | 'customer' | 'status' | 'replies' | 'created' | 'updated';

const SupportTicketsPage: React.FC = () => {
  const [rows, setRows] = useState<Row[]>([]);
  const [byStatus, setByStatus] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Status | 'All'>('Open');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [PAGE_SIZE, setPageSize] = usePageSize('tickets');

  const load = () => {
    setLoading(true);
    api.get('/api/admin/support/tickets')
      .then(({ data }: { data: { tickets?: Row[]; byStatus?: Record<string, number> } }) => { setRows(data?.tickets || []); setByStatus(data?.byStatus || {}); setError(null); })
      .catch((e: unknown) => setError(errText(e, 'Could not load support tickets.')))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => (filter === 'All' || r.status === filter) && (!q || [r.displayId, r.subject, r.category, r.user?.email, r.user?.name, r.customer?.name].some((v) => String(v || '').toLowerCase().includes(q))));
  }, [rows, filter, query]);

  const { sorted, sort, toggle } = useSort<Row, SortKey>(filtered, {
    id: (r) => r.displayId,
    subject: (r) => r.subject,
    customer: (r) => r.customer?.name || r.user?.email || '',
    status: (r) => STATUSES.indexOf(r.status),
    replies: (r) => r.replies,
    created: (r) => new Date(r.createdAt).getTime(),
    updated: (r) => new Date(r.lastReplyAt || r.updatedAt).getTime(),
  });
  useEffect(() => { setPage(1); }, [filter, query, sort, PAGE_SIZE]);
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const pageRows = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  if (openId) return <TicketView id={openId} onBack={() => setOpenId(null)} onChanged={load} />;

  const tabs: (Status | 'All')[] = ['Open', 'In Review', 'Closed', 'All'];
  const tabCount = (s: Status | 'All') => (s === 'All' ? rows.length : byStatus[s] ?? 0);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-lg font-semibold text-black">Support Tickets</h1>
        <p className="mt-1 text-sm text-black/70">Cases customers open under Help. Replies are emailed to the customer and shown in their Help page.</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter by status">
          {tabs.map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={filter === s}
              onClick={() => setFilter(s)}
              className={`inline-flex h-9 items-center gap-2 rounded-full border px-4 text-sm font-medium ${filter === s ? 'border-[#FF8A00] bg-[#FFF6ED] text-[#C4320A]' : 'border-[rgba(26,29,33,0.3)] bg-white text-[#111315] hover:bg-[#F3F4F6]'}`}
            >
              {s} <span className="text-xs opacity-70">{tabCount(s)}</span>
            </button>
          ))}
        </div>
        <label className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[rgba(17,19,21,0.4)]" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search case, subject, customer, email" aria-label="Search tickets" className="h-10 w-[300px] rounded-[4px] border border-[rgba(26,29,33,0.3)] bg-white pl-9 pr-3 text-sm outline-none focus:border-[#FF8A00]" />
        </label>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[rgba(26,29,33,0.3)]">
        <table className="w-full min-w-[900px] border-collapse text-left">
          <thead>
            <tr className="h-11 bg-[#F3F4F6]">
              <SortTh label="Case" sortKey="id" sort={sort} onSort={toggle} />
              <SortTh label="Subject" sortKey="subject" sort={sort} onSort={toggle} />
              <SortTh label="Customer" sortKey="customer" sort={sort} onSort={toggle} />
              <SortTh label="Status" sortKey="status" sort={sort} onSort={toggle} />
              <SortTh label="Replies" sortKey="replies" sort={sort} onSort={toggle} />
              <SortTh label="Opened" sortKey="created" sort={sort} onSort={toggle} />
              <SortTh label="Last activity" sortKey="updated" sort={sort} onSort={toggle} />
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={7} className="px-6 py-12 text-center text-sm text-[rgba(17,19,21,0.5)]">Loading…</td></tr>}
            {!loading && error && <tr><td colSpan={7} className="px-6 py-12 text-center text-sm text-[#D92D20]">{error}</td></tr>}
            {!loading && !error && sorted.length === 0 && (
              <tr><td colSpan={7} className="px-6 py-12 text-center text-sm text-[rgba(17,19,21,0.5)]">
                {rows.length === 0 ? 'No support tickets yet. Cases customers open under Help appear here.' : `No ${filter === 'All' ? '' : filter.toLowerCase() + ' '}tickets match.`}
              </td></tr>
            )}
            {!loading && !error && pageRows.map((r) => (
              <tr key={r.id} onClick={() => setOpenId(r.id)} className="h-[64px] cursor-pointer border-t border-[rgba(26,29,33,0.3)] hover:bg-[#FAFAFA]">
                <td className="px-6 text-sm font-medium text-[#111315]">
                  <button type="button" onClick={(e) => { e.stopPropagation(); setOpenId(r.id); }} className="hover:text-[#FF8A00] focus-visible:text-[#FF8A00]">{r.displayId}</button>
                </td>
                <td className="max-w-[280px] px-6"><p className="truncate text-sm text-[#111315]">{r.subject}</p><p className="text-xs text-[rgba(17,19,21,0.55)]">{r.category}</p></td>
                <td className="px-6"><p className="text-sm text-[#111315]">{r.customer?.name || '—'}</p><p className="text-xs text-[rgba(17,19,21,0.55)]">{r.user?.email || ''}</p></td>
                <td className="px-6"><StatusBadge s={r.status} /></td>
                <td className="px-6 text-sm text-[#111315]">{r.replies}{r.replies > 0 && r.lastReplyFromAdmin === false ? <span className="ml-2 text-xs text-[#C4320A]">customer replied</span> : null}</td>
                <td className="px-6 text-sm text-[#111315]">{fmt(r.createdAt)}</td>
                <td className="px-6 text-sm text-[#111315]">{fmt(r.lastReplyAt || r.updatedAt)}</td>
              </tr>
            ))}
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

export default SupportTicketsPage;
