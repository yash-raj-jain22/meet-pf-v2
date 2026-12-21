import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, MailCheck, Settings2, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { newsletterApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { MeridianLogo } from '@/components/brand/MeridianLogo';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/surfaces';
import { Switch } from '@/components/ui/switch';

export function NewsletterPage({ mode = 'preferences' }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const token = searchParams.get('token') || '';

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [subscriber, setSubscriber] = useState(null);
  const [manageToken, setManageToken] = useState(mode === 'verify' ? '' : token);

  useEffect(() => {
    let active = true;
    async function run() {
      if (!token) {
        setError('Missing verification or preference token.');
        setLoading(false);
        return;
      }
      setLoading(true);
      setError('');
      try {
        if (mode === 'verify') {
          const res = await newsletterApi.verify(token);
          if (!active) return;
          setSubscriber(res.subscriber);
          setManageToken(res.manageToken || '');
          if (res.manageToken) {
            setSearchParams({ token: res.manageToken }, { replace: true });
          }
        } else if (mode === 'unsubscribe') {
          const res = await newsletterApi.unsubscribe({ token });
          if (!active) return;
          setSubscriber(res.subscriber);
        } else {
          const res = await newsletterApi.getPreferences(token);
          if (!active) return;
          setSubscriber(res.subscriber);
        }
      } catch (err) {
        if (active) setError(getApiErrorMessage(err, 'Invalid or expired newsletter link'));
      } finally {
        if (active) setLoading(false);
      }
    }
    run();
    return () => {
      active = false;
    };
  }, [mode, token]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeToken = manageToken || token;

  const updatePref = async (patch) => {
    if (!activeToken) return;
    setSaving(true);
    try {
      const res = await newsletterApi.updatePreferences({
        token: activeToken,
        ...patch,
      });
      setSubscriber(res.subscriber);
      toast.success(
        res.unsubscribed ? 'Unsubscribed from all newsletter emails' : 'Email preferences updated'
      );
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="h-16 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 sm:px-6">
        <div className="mx-auto flex h-full max-w-4xl items-center justify-between">
          <Link to="/">
            <MeridianLogo />
          </Link>
          <Link to="/" className="text-sm font-medium text-[var(--accent-primary)] hover:underline">
            Back to Meridian
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-xl flex-1 px-4 py-12">
        <Card className="p-6 sm:p-8 space-y-5">
          {loading ? (
            <div className="py-10 text-center text-sm text-[var(--text-secondary)]">
              Loading newsletter preferences...
            </div>
          ) : error ? (
            <div className="space-y-4 text-center py-6">
              <XCircle className="mx-auto h-10 w-10 text-[var(--danger)]" />
              <h1 className="text-lg font-semibold">Link unavailable</h1>
              <p className="text-sm text-[var(--text-secondary)]">{error}</p>
              <Link to="/">
                <Button variant="secondary" size="sm">Return home</Button>
              </Link>
            </div>
          ) : subscriber ? (
            <>
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                  {mode === 'verify' ? (
                    <MailCheck className="h-5 w-5" />
                  ) : (
                    <Settings2 className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <h1 className="text-xl font-semibold">
                    {mode === 'verify'
                      ? 'Subscription confirmed'
                      : subscriber.status === 'unsubscribed'
                        ? 'You are unsubscribed'
                        : 'Email preferences'}
                  </h1>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    Recipient: <strong className="text-[var(--text-primary)]">{subscriber.email}</strong>{' '}
                    · Status: <span className="capitalize">{subscriber.status.replace('_', ' ')}</span>
                  </p>
                </div>
              </div>

              {subscriber.status === 'subscribed' && (
                <div className="flex items-center gap-2 rounded-xl bg-[var(--success-soft)] px-3.5 py-2.5 text-xs text-[var(--success)]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  Verified subscription active. Essential meeting/account emails are managed separately in Account Settings.
                </div>
              )}

              <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4 text-sm">
                {[
                  {
                    key: 'productUpdates',
                    label: 'Product updates',
                    desc: 'Release notes, stability fixes, and platform improvements.',
                  },
                  {
                    key: 'featureAnnouncements',
                    label: 'Feature announcements',
                    desc: 'Guides when major capabilities like storage providers roll out.',
                  },
                  {
                    key: 'newsletters',
                    label: 'General newsletter',
                    desc: 'Periodic Meridian summaries and tips.',
                  },
                  {
                    key: 'occasionalPromotions',
                    label: 'Occasional highlights',
                    desc: 'Optional updates on new optional integrations.',
                  },
                ].map((item) => (
                  <div key={item.key} className="flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium">{item.label}</div>
                      <div className="text-xs text-[var(--text-muted)]">{item.desc}</div>
                    </div>
                    <Switch
                      disabled={saving || subscriber.status === 'unsubscribed'}
                      checked={Boolean(subscriber.preferences?.[item.key])}
                      onCheckedChange={(v) =>
                        updatePref({
                          preferences: { ...subscriber.preferences, [item.key]: v },
                        })
                      }
                    />
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-4">
                {subscriber.status === 'unsubscribed' ? (
                  <Button
                    size="sm"
                    disabled={saving}
                    onClick={() => updatePref({ resubscribe: true })}
                  >
                    Re-enable subscription
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={saving}
                    onClick={() => updatePref({ unsubscribe: true })}
                  >
                    Unsubscribe from all newsletters
                  </Button>
                )}
                <Link to="/">
                  <Button size="sm" variant="ghost">Done</Button>
                </Link>
              </div>
            </>
          ) : null}
        </Card>
      </main>

      <LegalFooter />
    </div>
  );
}
