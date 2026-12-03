import React, { useEffect, useState } from 'react';
import { CalendarPlus, CreditCard, Ban } from 'lucide-react';
import api from '../../lib/api';
import ConfirmModal from './ConfirmModal';

/**
 * Super Admin -> Organizations -> Organization detail -> Subscription.
 * One customer's subscription (it lives on the organization owner) with the
 * three things a platform admin does to it: change the plan, extend a trial,
 * or end the subscription now. Backed by billing-service:
 *   GET   /api/billing/admin/subscriptions/:userId
 *   PATCH /api/billing/set-plan                         { userId, plan }
 *   POST  /api/billing/admin/subscriptions/:userId/extend-trial { days }
 *   POST  /api/billing/admin/subscriptions/:userId/end
 */

type Sub = {
  plan: string;
  planName: string;
  status: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  trialExpired: boolean;
  stripeBilled: boolean;
  serverTime: string;
};

type PlanOption = { id: string; name: string; status?: string };

type Confirm = { variant: 'suspend' | 'activate' | 'delete'; title: string; message: string; confirmLabel: string; onConfirm: () => void } | null;

const fmtDate = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const errText = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;

const SubscriptionBox: React.FC<{ ownerId?: string; ownerName?: string; onChanged?: () => void }> = ({ ownerId, ownerName, onChanged }) => {
  const [sub, setSub] = useState<Sub | null>(null);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [planChoice, setPlanChoice] = useState('');
  const [days, setDays] = useState('7');
  const [confirm, setConfirm] = useState<Confirm>(null);

  const load = () => {
    if (!ownerId) { setLoading(false); return; }
    setLoading(true);
    Promise.all([
      api.get(`/api/billing/admin/subscriptions/${ownerId}`),
      api.get('/api/admin/plans'),
    ])
      .then(([s, p]: [{ data: Sub }, { data: { plans?: PlanOption[] } }]) => {
        setSub(s.data);
        const active = (p.data?.plans || []).filter((x) => !x.status || x.status === 'Active');
        setPlans(active);
        setPlanChoice(String(s.data?.plan || '').toUpperCase());
        setError(null);
      })
      .catch((e) => setError(errText(e, 'Could not load the subscription.')))
      .finally(() => setLoading(false));
  };
  useEffect(load, [ownerId]);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(null); setNotice(null);
    try { await fn(); setConfirm(null); setNotice(done); load(); onChanged?.(); }
    catch (e) { setConfirm(null); setError(errText(e, 'That did not work. Please try again.')); }
    finally { setBusy(false); }
  };

  if (!ownerId) {
    return (
      <section className="rounded-xl border border-[rgba(26,29,33,0.2)] bg-white p-6">
        <h3 className="text-base font-semibold text-[#111315]">Subscription</h3>
        <p className="mt-2 text-sm text-[rgba(17,19,21,0.6)]">This organization has no owner with a subscription yet.</p>
      </section>
    );
  }

  const isTrial = sub?.plan === 'TRIAL';
  const now = sub ? new Date(sub.serverTime).getTime() : Date.now();
  const endMs = sub?.currentPeriodEnd ? new Date(sub.currentPeriodEnd).getTime() : null;
  const daysLeft = endMs !== null ? Math.ceil((endMs - now) / 86_400_000) : null;
  const state = !sub ? '—'
    : isTrial && sub.trialExpired ? 'Trial ended (locked)'
    : isTrial ? `Trial, ${daysLeft !== null ? `${Math.max(0, daysLeft)} day${daysLeft === 1 ? '' : 's'} left` : 'no end date'}`
    : sub.status === 'CANCELLED' ? 'Cancelled'
    : sub.stripeBilled ? 'Paid through Stripe' : 'Granted by admin';
  const planChanged = !!sub && planChoice && planChoice !== sub.plan;
  const daysNum = Math.floor(Number(days));
  const daysValid = Number.isFinite(daysNum) && daysNum >= 1 && daysNum <= 365;
  const who = ownerName ? ` for ${ownerName}` : '';

  const askChangePlan = () => {
    const target = plans.find((p) => p.id.toUpperCase() === planChoice)?.name || planChoice;
    setConfirm({
      variant: 'activate',
      title: `Change plan to ${target}?`,
      message: planChoice === 'TRIAL'
        ? `This puts the organization back on a free trial${who}.`
        : `This gives the organization the ${target} plan${who} straight away, with no end date and no charge.${sub?.stripeBilled ? ' They are paying through Stripe: this does not change or stop what Stripe charges them. Cancel that in Stripe, or use End subscription.' : ''}`,
      confirmLabel: 'Change plan',
      onConfirm: () => run(() => api.patch('/api/billing/set-plan', { userId: ownerId, plan: planChoice }), `Plan changed to ${target}.`),
    });
  };
  const extendTrial = () => run(
    () => api.post(`/api/billing/admin/subscriptions/${ownerId}/extend-trial`, { days: daysNum }),
    `Trial extended by ${daysNum} day${daysNum === 1 ? '' : 's'}.`,
  );
  const askEnd = () => setConfirm({
    variant: 'delete',
    title: 'End subscription now?',
    message: `Every member of this organization is locked out at once and sees “Your free trial ended” until they pay or you give them a plan again.${sub?.stripeBilled ? ' Their Stripe subscription is cancelled immediately, with no refund.' : ''}`,
    confirmLabel: 'End subscription',
    onConfirm: () => run(() => api.post(`/api/billing/admin/subscriptions/${ownerId}/end`), 'Subscription ended.'),
  });

  return (
    <section className="rounded-xl border border-[rgba(26,29,33,0.2)] bg-white p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-[#111315]">Subscription</h3>
        {ownerName && <span className="text-xs text-[rgba(17,19,21,0.6)]">Held by the owner, {ownerName}</span>}
      </div>

      {loading && <p className="mt-4 text-sm text-[rgba(17,19,21,0.5)]">Loading…</p>}

      {!loading && sub && (
        <>
          <dl className="mt-4 grid grid-cols-1 gap-x-8 gap-y-2 text-sm sm:grid-cols-3">
            <div><dt className="text-[rgba(17,19,21,0.6)]">Plan</dt><dd className="font-medium text-[#111315]">{sub.planName}</dd></div>
            <div><dt className="text-[rgba(17,19,21,0.6)]">State</dt><dd className={`font-medium ${isTrial && sub.trialExpired ? 'text-[#D92D20]' : 'text-[#111315]'}`}>{state}</dd></div>
            <div><dt className="text-[rgba(17,19,21,0.6)]">{isTrial ? 'Trial ends' : 'Renews or ends'}</dt><dd className="font-medium text-[#111315]">{sub.currentPeriodEnd ? fmtDate(sub.currentPeriodEnd) : 'No end date'}</dd></div>
          </dl>

          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 text-sm font-medium text-[#111315]"><CreditCard size={16} /> Change plan</label>
              <div className="flex gap-2">
                <select value={planChoice} onChange={(e) => setPlanChoice(e.target.value)} disabled={busy} className="h-10 min-w-0 flex-1 rounded-[4px] border border-[rgba(26,29,33,0.3)] bg-white px-3 text-sm text-[#111315]">
                  {plans.map((p) => <option key={p.id} value={p.id.toUpperCase()}>{p.name}</option>)}
                </select>
                <button onClick={askChangePlan} disabled={busy || !planChanged} className="h-10 shrink-0 rounded-[4px] bg-gradient-to-r from-[#FF8A00] to-[#FFB347] px-4 text-sm font-medium text-white hover:opacity-95 disabled:opacity-40">Apply</button>
              </div>
              <p className="text-xs text-[rgba(17,19,21,0.6)]">Takes effect at once, with no charge.</p>
            </div>

            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 text-sm font-medium text-[#111315]"><CalendarPlus size={16} /> Extend trial</label>
              <div className="flex gap-2">
                <input type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} disabled={busy || !isTrial} className="h-10 w-24 rounded-[4px] border border-[rgba(26,29,33,0.3)] px-3 text-sm text-[#111315] disabled:bg-[#F5F5F5]" />
                <span className="self-center text-sm text-[rgba(17,19,21,0.6)]">days</span>
                <button onClick={extendTrial} disabled={busy || !isTrial || !daysValid} className="h-10 shrink-0 rounded-[4px] border border-[rgba(26,29,33,0.3)] bg-white px-4 text-sm font-medium text-[#111315] hover:bg-[#F3F4F6] disabled:opacity-40">Extend</button>
              </div>
              <p className="text-xs text-[rgba(17,19,21,0.6)]">{isTrial ? (sub.trialExpired ? 'Unlocks the account for this many days from today.' : 'Added to the current end date.') : 'Only for customers on a trial.'}</p>
            </div>

            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 text-sm font-medium text-[#111315]"><Ban size={16} /> End subscription</label>
              <button onClick={askEnd} disabled={busy || (isTrial && sub.trialExpired)} className="h-10 rounded-[4px] border border-[#FECDCA] bg-white px-4 text-sm font-medium text-[#D92D20] hover:bg-[#FEF3F2] disabled:opacity-40">End now</button>
              <p className="text-xs text-[rgba(17,19,21,0.6)]">Locks the organization{sub.stripeBilled ? ' and cancels Stripe billing' : ''}.</p>
            </div>
          </div>

          {sub.stripeBilled && !isTrial && (
            <p className="mt-4 rounded-lg bg-[#FFF6ED] px-4 py-2 text-xs text-[#B54708]">This customer pays through Stripe. Changing the plan here does not change what Stripe charges them.</p>
          )}
        </>
      )}

      {notice && <p className="mt-4 rounded-lg bg-[#ECFDF3] px-4 py-2 text-sm text-[#039855]">{notice}</p>}
      {error && <p className="mt-4 rounded-lg bg-[#FEF3F2] px-4 py-2 text-sm text-[#D92D20]">{error}</p>}

      {confirm && (
        <ConfirmModal
          variant={confirm.variant}
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.confirmLabel}
          loading={busy}
          onConfirm={confirm.onConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
    </section>
  );
};

export default SubscriptionBox;
