import { prisma } from '@remotelink/shared';

/**
 * Throw-away mailbox check for NEW email sign-ups only. Existing accounts,
 * invitations and Google/Apple sign-in are never checked here.
 *
 * Two sources: the public disposable-email-domains list (about 120,000
 * domains, loaded once on first use) and the super admin's own extra list in
 * Platform Settings, for domains the public list does not have yet. The super
 * admin can switch the whole rule off (signupBlockDisposable).
 */

let publicList: Set<string> | null = null;
const loadPublicList = (): Set<string> => {
  if (publicList) return publicList;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const domains: string[] = require('disposable-email-domains');
    publicList = new Set(domains.map((d) => String(d).toLowerCase()));
  } catch (err: any) {
    console.error('[Auth] disposable-email-domains list not available:', err?.message);
    publicList = new Set();
  }
  return publicList;
};

export const emailDomain = (email: string) =>
  String(email || '').trim().toLowerCase().split('@')[1] || '';

/** The domain and each parent domain: mail.foo.example -> mail.foo.example, foo.example, example. */
const domainAndParents = (domain: string) => {
  const parts = domain.split('.');
  const out: string[] = [];
  for (let i = 0; i < parts.length - 1; i++) out.push(parts.slice(i).join('.'));
  return out;
};

export const normalizeBlockedDomains = (input: unknown): string[] => {
  const raw = Array.isArray(input) ? input : String(input ?? '').split(/[\s,;]+/);
  const clean = raw
    .map((d) => String(d).trim().toLowerCase().replace(/^@/, '').replace(/^\*\./, ''))
    .filter((d) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d));
  return Array.from(new Set(clean)).sort().slice(0, 2000);
};

type SignupRule = { signupBlockDisposable?: boolean | null; signupBlockedDomains?: string[] | null } | null | undefined;

/** The rule itself, without the database: used by the routes and the tests. */
export function emailBlockedByRule(email: string, settings: SignupRule): boolean {
  const domain = emailDomain(email);
  if (!domain) return false;
  if (settings && settings.signupBlockDisposable === false) return false;
  const extra = new Set<string>((settings?.signupBlockedDomains || []).map((d) => String(d).toLowerCase()));
  const list = loadPublicList();
  return domainAndParents(domain).some((d) => list.has(d) || extra.has(d));
}

/** True when a new sign-up with this email must be refused. */
export async function isBlockedSignupEmail(email: string): Promise<boolean> {
  const settings: any = await prisma.platformSettings.findFirst().catch(() => null);
  return emailBlockedByRule(email, settings);
}

export const DISPOSABLE_EMAIL_MESSAGE =
  'Temporary or disposable email addresses cannot be used to sign up. Please use your own work or personal email address.';
