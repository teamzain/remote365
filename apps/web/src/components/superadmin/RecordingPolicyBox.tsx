import React, { useEffect, useState } from 'react';
import { CircleDot } from 'lucide-react';
import api from '../../lib/api';

/**
 * Super Admin -> Customers & Licenses -> customer -> Recording policy.
 * Each field either follows the platform default (Settings > Recording
 * Policies) or is set for this customer only. Backed by
 *   GET/PATCH /api/admin/settings/customers/:orgId/recording
 * Viewers get the merged policy from /api/auth/recording-policy when a
 * session starts. Recordings save on the viewer's own computer today, so
 * retention and the storage quota are stored now and take effect with the
 * server recording library.
 */

type Policy = {
  recordingAutoRecord: string | null;
  recordingQuality: string | null;
  recordingRetentionDays: number | null;
  recordingStorage: string | null;
  recordingStorageQuotaGb: number | null;
  recordingWatermark: boolean | null;
  recordingOnlyAdminsDownload: boolean | null;
};
type Resp = { override: Policy; platform: Policy };

const DEFAULT = '__default__';
const AUTO: Record<string, string> = { always: 'Always', ask: 'Ask before recording', never: 'Never' };
const QUALITY: Record<string, string> = { '720p': '720p (HD)', '1080p': '1080p (Full HD)', '1440p': '1440p (2K)' };
const RETENTION: Record<string, string> = { 7: '7 days', 30: '30 days', 90: '90 days', 180: '180 days', 365: '1 year', 0: 'Keep forever' };
const STORAGE: Record<string, string> = { local: "Viewer's computer" };
const YESNO: Record<string, string> = { true: 'On', false: 'Off' };
const DOWNLOAD: Record<string, string> = { true: 'Owners and admins only', false: 'Everyone in the customer' };

const errText = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;

type Form = Record<keyof Policy, string>;
const toForm = (p: Policy): Form => ({
  recordingAutoRecord: p.recordingAutoRecord ?? DEFAULT,
  recordingQuality: p.recordingQuality ?? DEFAULT,
  recordingRetentionDays: p.recordingRetentionDays === null || p.recordingRetentionDays === undefined ? DEFAULT : String(p.recordingRetentionDays),
  recordingStorage: p.recordingStorage ?? DEFAULT,
  recordingStorageQuotaGb: p.recordingStorageQuotaGb === null || p.recordingStorageQuotaGb === undefined ? '' : String(p.recordingStorageQuotaGb),
  recordingWatermark: p.recordingWatermark === null || p.recordingWatermark === undefined ? DEFAULT : String(p.recordingWatermark),
  recordingOnlyAdminsDownload: p.recordingOnlyAdminsDownload === null || p.recordingOnlyAdminsDownload === undefined ? DEFAULT : String(p.recordingOnlyAdminsDownload),
});
const toPayload = (f: Form) => ({
  recordingAutoRecord: f.recordingAutoRecord === DEFAULT ? null : f.recordingAutoRecord,
  recordingQuality: f.recordingQuality === DEFAULT ? null : f.recordingQuality,
  recordingRetentionDays: f.recordingRetentionDays === DEFAULT ? null : Number(f.recordingRetentionDays),
  recordingStorage: f.recordingStorage === DEFAULT ? null : f.recordingStorage,
  recordingStorageQuotaGb: f.recordingStorageQuotaGb.trim() === '' ? null : Number(f.recordingStorageQuotaGb),
  recordingWatermark: f.recordingWatermark === DEFAULT ? null : f.recordingWatermark === 'true',
  recordingOnlyAdminsDownload: f.recordingOnlyAdminsDownload === DEFAULT ? null : f.recordingOnlyAdminsDownload === 'true',
});

const PolicySelect: React.FC<{
  label: string; value: string; onChange: (v: string) => void; options: Record<string, string>;
  platformLabel: string; disabled?: boolean; help?: string;
}> = ({ label, value, onChange, options, platformLabel, disabled, help }) => (
  <label className="flex min-w-0 flex-col gap-1.5">
    <span className="text-sm font-medium text-[#111315]">{label}</span>
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      className={`h-10 rounded-[4px] border bg-white px-3 text-sm ${value === DEFAULT ? 'border-[rgba(26,29,33,0.3)] text-[rgba(17,19,21,0.6)]' : 'border-[#FF8A00] text-[#111315]'}`}
    >
      <option value={DEFAULT}>Platform default ({platformLabel})</option>
      {Object.entries(options).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
    {help && <span className="text-xs text-[rgba(17,19,21,0.55)]">{help}</span>}
  </label>
);

const RecordingPolicyBox: React.FC<{ orgId: string }> = ({ orgId }) => {
  const [data, setData] = useState<Resp | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api.get(`/api/admin/settings/customers/${orgId}/recording`)
      .then(({ data: d }: { data: Resp }) => { if (!cancelled) { setData(d); setForm(toForm(d.override)); setError(null); } })
      .catch((e: unknown) => { if (!cancelled) setError(errText(e, 'Could not load the recording policy.')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [orgId]);

  const saved = data ? toForm(data.override) : null;
  const dirty = !!form && !!saved && (Object.keys(form) as (keyof Form)[]).some((k) => form[k] !== saved[k]);
  const quotaBad = !!form && form.recordingStorageQuotaGb.trim() !== '' && !(Number(form.recordingStorageQuotaGb) >= 0 && Number(form.recordingStorageQuotaGb) <= 100000);
  const overrides = saved ? (Object.keys(saved) as (keyof Form)[]).filter((k) => saved[k] !== DEFAULT && saved[k] !== '').length : 0;

  const save = async (payload: ReturnType<typeof toPayload>, done: string) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const { data: d } = await api.patch(`/api/admin/settings/customers/${orgId}/recording`, payload);
      setData(d); setForm(toForm(d.override)); setNotice(done);
    } catch (e) {
      setError(errText(e, 'Saving failed. Try again.'));
    } finally {
      setBusy(false);
    }
  };
  const resetAll = () => save({
    recordingAutoRecord: null, recordingQuality: null, recordingRetentionDays: null, recordingStorage: null,
    recordingStorageQuotaGb: null, recordingWatermark: null, recordingOnlyAdminsDownload: null,
  }, 'This customer now follows the platform default.');

  const set = (k: keyof Form) => (v: string) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const p = data?.platform;

  return (
    <section className="rounded-xl border border-[rgba(26,29,33,0.2)] bg-white p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-semibold text-[#111315]"><CircleDot size={16} /> Recording policy</h3>
        {!loading && data && (
          <span className="text-xs text-[rgba(17,19,21,0.6)]">
            {overrides === 0 ? 'Follows the platform default' : `${overrides} setting${overrides === 1 ? '' : 's'} set for this customer`}
          </span>
        )}
      </div>

      {loading && <p className="mt-4 text-sm text-[rgba(17,19,21,0.5)]">Loading…</p>}

      {!loading && form && p && (
        <>
          <div className="mt-5 grid grid-cols-1 gap-x-8 gap-y-5 md:grid-cols-2 xl:grid-cols-3">
            <PolicySelect label="Auto-record sessions" value={form.recordingAutoRecord} onChange={set('recordingAutoRecord')} options={AUTO} platformLabel={AUTO[String(p.recordingAutoRecord)] || '—'} disabled={busy} />
            <PolicySelect label="Recording quality" value={form.recordingQuality} onChange={set('recordingQuality')} options={QUALITY} platformLabel={QUALITY[String(p.recordingQuality)] || '—'} disabled={busy} />
            <PolicySelect label="Watermark" value={form.recordingWatermark} onChange={set('recordingWatermark')} options={YESNO} platformLabel={YESNO[String(p.recordingWatermark)] || '—'} disabled={busy} />
            <PolicySelect label="Who can save recordings" value={form.recordingOnlyAdminsDownload} onChange={set('recordingOnlyAdminsDownload')} options={DOWNLOAD} platformLabel={DOWNLOAD[String(p.recordingOnlyAdminsDownload)] || '—'} disabled={busy} />
            <PolicySelect label="Keep recordings for" value={form.recordingRetentionDays} onChange={set('recordingRetentionDays')} options={RETENTION} platformLabel={RETENTION[String(p.recordingRetentionDays)] || `${p.recordingRetentionDays} days`} disabled={busy} help="Applies to the server recording library." />
            <PolicySelect label="Storage location" value={form.recordingStorage} onChange={set('recordingStorage')} options={STORAGE} platformLabel={STORAGE[String(p.recordingStorage)] || '—'} disabled={busy} help="Cloud storage is planned, not available yet." />
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="text-sm font-medium text-[#111315]">Storage quota</span>
              <div className="flex items-center gap-2">
                <input
                  type="number" min={0} max={100000} inputMode="numeric"
                  value={form.recordingStorageQuotaGb}
                  onChange={(e) => set('recordingStorageQuotaGb')(e.target.value)}
                  placeholder="No limit set"
                  disabled={busy}
                  aria-invalid={quotaBad}
                  className={`h-10 w-32 rounded-[4px] border px-3 text-sm text-[#111315] ${quotaBad ? 'border-[#D92D20]' : form.recordingStorageQuotaGb ? 'border-[#FF8A00]' : 'border-[rgba(26,29,33,0.3)]'}`}
                />
                <span className="text-sm text-[rgba(17,19,21,0.6)]">GB</span>
              </div>
              <span className="text-xs text-[rgba(17,19,21,0.55)]">{quotaBad ? 'Enter 0 to 100000 GB, or leave it empty.' : 'Applies to the server recording library. Empty = no limit.'}</span>
            </label>
          </div>

          <p className="mt-5 rounded-lg bg-[#F9FAFB] px-4 py-2 text-xs text-[rgba(17,19,21,0.7)]">
            Auto-record, quality, watermark and who can save recordings apply from this customer&apos;s next session.
            Recordings save on the viewer&apos;s computer today, so retention and the quota are kept for the server recording library.
          </p>

          <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
            <button onClick={resetAll} disabled={busy || overrides === 0} className="h-10 rounded-[4px] border border-[rgba(26,29,33,0.3)] bg-white px-4 text-sm font-medium text-[#111315] hover:bg-[#F3F4F6] disabled:opacity-40">Use platform default for all</button>
            <button onClick={() => saved && setForm(saved)} disabled={busy || !dirty} className="h-10 rounded-[4px] border border-[rgba(26,29,33,0.3)] bg-white px-4 text-sm font-medium text-[#111315] hover:bg-[#F3F4F6] disabled:opacity-40">Cancel</button>
            <button onClick={() => save(toPayload(form), 'Recording policy saved.')} disabled={busy || !dirty || quotaBad} className="h-10 rounded-[4px] bg-gradient-to-r from-[#FF8A00] to-[#FFB347] px-5 text-sm font-medium text-white hover:opacity-95 disabled:opacity-40">{busy ? 'Saving…' : 'Save policy'}</button>
          </div>
        </>
      )}

      {notice && <p className="mt-4 rounded-lg bg-[#ECFDF3] px-4 py-2 text-sm text-[#039855]">{notice}</p>}
      {error && <p className="mt-4 rounded-lg bg-[#FEF3F2] px-4 py-2 text-sm text-[#D92D20]">{error}</p>}
    </section>
  );
};

export default RecordingPolicyBox;
