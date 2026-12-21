import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, MailCheck, Settings2, X } from 'lucide-react';
import { toast } from 'sonner';
import { newsletterApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/surfaces';
import { Switch } from '@/components/ui/switch';

export function DashboardNewsletterBanner({ enabled = true }) {
  const queryClient = useQueryClient();
  const [showPrefs, setShowPrefs] = useState(false);

  const { data } = useQuery({
    queryKey: ['my-newsletter-status'],
    queryFn: newsletterApi.myStatus,
    enabled,
  });

  const subscribeMutation = useMutation({
    mutationFn: () =>
      newsletterApi.mySubscribe({
        consent: true,
        source: 'dashboard',
        preferences: {
          productUpdates: true,
          featureAnnouncements: true,
          newsletters: true,
          occasionalPromotions: false,
        },
      }),
    onSuccess: () => {
      toast.success('Subscribed to Meridian updates');
      queryClient.invalidateQueries({ queryKey: ['my-newsletter-status'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const dismissMutation = useMutation({
    mutationFn: newsletterApi.myDismiss,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['my-newsletter-status'] });
    },
  });

  const prefMutation = useMutation({
    mutationFn: (prefs) => newsletterApi.myPreferences({ preferences: prefs }),
    onSuccess: () => {
      toast.success('Newsletter preferences saved');
      queryClient.invalidateQueries({ queryKey: ['my-newsletter-status'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (!data?.shouldShowDashboardInvite) return null;

  return (
    <Card className="p-4 sm:p-5 border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
            <BellRing className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Stay up to date with new features and improvements.
            </h3>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Receive occasional release notes and reliability updates. Security and meeting emails remain separate.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            size="sm"
            onClick={() => subscribeMutation.mutate()}
            loading={subscribeMutation.isPending}
          >
            <MailCheck className="h-3.5 w-3.5" />
            Subscribe
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setShowPrefs((v) => !v)}
          >
            <Settings2 className="h-3.5 w-3.5" />
            Preferences
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => dismissMutation.mutate()}
            loading={dismissMutation.isPending}
          >
            Maybe later
          </Button>
          <button
            type="button"
            aria-label="Dismiss invitation"
            onClick={() => dismissMutation.mutate()}
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {showPrefs && (
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-[var(--border-subtle)] pt-3 text-xs">
          {[
            { key: 'productUpdates', label: 'Product updates & fixes' },
            { key: 'featureAnnouncements', label: 'Major feature releases' },
            { key: 'newsletters', label: 'Monthly digest newsletter' },
            { key: 'occasionalPromotions', label: 'Occasional highlights' },
          ].map((item) => (
            <div key={item.key} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-surface-subtle)]/60 px-3 py-2">
              <span>{item.label}</span>
              <Switch
                checked={Boolean(data?.preferences?.[item.key])}
                onCheckedChange={(v) =>
                  prefMutation.mutate({
                    ...(data?.preferences || {}),
                    [item.key]: v,
                  })
                }
              />
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
