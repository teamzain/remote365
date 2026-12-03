import React, { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import api from '../../../lib/api';
import { Toggle } from './fields';

/**
 * Settings -> Sign-up rules. Applies to NEW email sign-ups only: accounts
 * that already exist keep signing in, and Google/Apple sign-in is not checked.
 * The server checks a public list of about 120,000 throw-away mail domains
 * plus the extra domains typed here (for ones the public list lacks).
 */

const toText = (list: unknown) => (Array.isArray(list) ? list.join('\n') : '');
const toList = (text: string) =>
  Array.from(new Set(text.split(/[\s,;]+/).map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean)));

const SignupSettings: React.FC = () => {
  const [block, setBlock] = useState(true);
  const [domains, setDomains] = useState('');
  const [saved, setSaved] = useState<{ block: boolean; domains: string }>({ block: true, domains: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [flash, setFlash] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.get('/api/admin/settings');
        if (cancelled) return;
        const b = data?.signupBlockDisposable ?? true;
        const d = toText(data?.signupBlockedDomains);
        setBlock(b); setDomains(d); setSaved({ block: b, domains: d });
      } catch {
        if (!cancelled) setError('Could not load the sign-up rules. Check your connection and reload.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(false), 2500);
    return () => clearTimeout(t);
  }, [flash]);

  const dirty = block !== saved.block || toList(domains).join('\n') !== toList(saved.domains).join('\n');

  const save = async () => {
    setSaving(true); setError(null);
    try {
      const { data } = await api.patch('/api/admin/settings', { signupBlockDisposable: block, signupBlockedDomains: toList(domains) });
      const b = data?.signupBlockDisposable ?? block;
      const d = toText(data?.signupBlockedDomains);
      setBlock(b); setDomains(d); setSaved({ block: b, domains: d }); setFlash(true);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Saving failed. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const count = toList(domains).length;

  return (
    <div className={`flex max-w-[760px] flex-col gap-7 ${loading ? 'pointer-events-none opacity-60' : ''}`}>
      <section className="flex items-start justify-between gap-6">
        <div className="flex flex-col gap-1">
          <h3 className="text-base font-semibold leading-[23px] text-black">Block disposable email addresses</h3>
          <p className="m-0 text-sm text-[rgba(17,19,21,0.7)]">
            New sign-ups with a throw-away mailbox (for example Mailinator or 10MinuteMail) are refused.
            Existing accounts are not affected, and Google or Apple sign-in is not checked.
          </p>
        </div>
        <Toggle checked={block} label="Block disposable email addresses" onChange={() => setBlock((b) => !b)} />
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-base font-semibold leading-[23px] text-black">Extra blocked domains</h3>
        <p className="m-0 text-sm text-[rgba(17,19,21,0.7)]">
          The public list covers about 120,000 domains. Add any it misses, one per line. Subdomains are blocked too.
        </p>
        <textarea
          value={domains}
          onChange={(e) => setDomains(e.target.value)}
          disabled={!block}
          rows={8}
          spellCheck={false}
          placeholder={'olipii.com\nexample-temp-mail.net'}
          aria-label="Extra blocked domains"
          className="w-full rounded-[4px] border border-[rgba(26,29,33,0.3)] bg-white px-4 py-3 font-[inherit] text-sm text-[#111315] outline-none placeholder:text-[rgba(17,19,21,0.3)] focus:border-[#FF8A00] disabled:bg-[#F9FAFB] disabled:text-[rgba(17,19,21,0.4)]"
        />
        <span className="text-xs text-[rgba(17,19,21,0.5)]">{count} {count === 1 ? 'domain' : 'domains'}</span>
      </section>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {error && <span className="mr-2 text-sm font-medium text-[#D92D20]">{error}</span>}
        {flash && !error && (
          <span className="mr-2 inline-flex items-center gap-1 text-sm font-medium text-[#12B76A]">
            <Check size={16} /> Saved. New sign-ups follow this rule now.
          </span>
        )}
        <button
          onClick={() => { setBlock(saved.block); setDomains(saved.domains); }}
          disabled={!dirty || saving}
          className="inline-flex h-10 w-[120px] items-center justify-center rounded-[32px] border border-[rgba(26,29,33,0.3)] text-sm font-medium text-[#111315] disabled:opacity-40"
        >
          Cancel
        </button>
        <button
          onClick={save}
          disabled={!dirty || saving}
          className="inline-flex h-10 w-[150px] items-center justify-center rounded-[32px] text-sm font-medium text-white disabled:opacity-60"
          style={{ background: 'linear-gradient(118.29deg, #FF8A00 38.71%, #FFB347 88.95%)' }}
        >
          {saving ? 'Saving…' : 'Save Changes'}
        </button>
      </div>
    </div>
  );
};

export default SignupSettings;
