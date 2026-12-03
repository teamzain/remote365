import { effectivePlanId } from '@remotelink/shared';

/**
 * One rule, used by every super-admin count, for "which subscription is this
 * customer's": the subscription of the customer's earliest non-deleted OWNER,
 * else of its earliest non-deleted member that has one. A customer can carry
 * more than one subscription row (an invited owner who had their own trial),
 * and the platform super admin has a subscription with no customer at all;
 * counting raw rows made Home say 10 paid customers while Billing and the
 * plans page said 12.
 */

export type SubUser = {
  role?: string | null;
  status?: string | null;
  createdAt?: Date | string | null;
  subscription?: any;
};

const time = (d?: Date | string | null) => (d ? new Date(d).getTime() : 0);

export function pickCustomerSubscriptionUser<T extends SubUser>(users: T[] | null | undefined): T | undefined {
  const withSub = (users || []).filter((u) => u.subscription);
  if (!withSub.length) return undefined;
  const live = withSub.filter((u) => String(u.status || 'ACTIVE').toUpperCase() !== 'DELETED');
  const pool = live.length ? live : withSub;
  const byAge = [...pool].sort((a, b) => time(a.createdAt) - time(b.createdAt));
  return byAge.find((u) => String(u.role || '').toUpperCase() === 'OWNER') || byAge[0];
}

/** Trial state of a subscription: running, ended (the customer is locked out), or not a trial. */
export function trialState(sub: any, now = Date.now()): { onTrial: boolean; trialEnded: boolean; trialEndsAt: string | null; trialDaysLeft: number | null } {
  const onTrial = String(effectivePlanId(sub)).toUpperCase() === 'TRIAL';
  const end = sub?.currentPeriodEnd ? new Date(sub.currentPeriodEnd).getTime() : null;
  if (!onTrial) return { onTrial, trialEnded: false, trialEndsAt: null, trialDaysLeft: null };
  return {
    onTrial,
    trialEnded: end !== null && end <= now,
    trialEndsAt: end !== null ? new Date(end).toISOString() : null,
    trialDaysLeft: end !== null ? Math.max(0, Math.ceil((end - now) / 86_400_000)) : null,
  };
}

/** Paid through Stripe, as opposed to a plan an admin granted for free. */
export const billedThroughStripe = (sub: any) =>
  !!sub?.stripeSubscriptionId && !String(sub.stripeSubscriptionId).startsWith('local_');
