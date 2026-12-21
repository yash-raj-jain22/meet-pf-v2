import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Card, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/surfaces';
import { EmailDashboardTab } from './email/EmailDashboardTab';
import { EmailProvidersTab } from './email/EmailProvidersTab';
import { EmailStudioTab } from './email/EmailStudioTab';
import { EmailCampaignsTab } from './email/EmailCampaignsTab';
import { EmailAutomationsTab } from './email/EmailAutomationsTab';

export function AdminEmailSection() {
  const queryClient = useQueryClient();

  const { data: overview, isLoading } = useQuery({
    queryKey: ['admin-email-overview'],
    queryFn: () => adminApi.emailOverview(30),
  });
  const { data: templatesData } = useQuery({
    queryKey: ['admin-email-templates'],
    queryFn: () => adminApi.emailTemplates({}),
  });
  const { data: automationsData } = useQuery({
    queryKey: ['admin-email-automations'],
    queryFn: adminApi.emailAutomations,
  });

  const cfg = overview?.config;
  const [form, setForm] = useState(null);
  const [queueForm, setQueueForm] = useState(null);

  useEffect(() => {
    if (cfg && !form) {
      setForm({
        primaryProvider: cfg.primaryProvider,
        fallbackProvider: cfg.fallbackProvider,
        senderName: cfg.senderName || '',
        senderEmail: cfg.senderEmail || '',
        replyToName: cfg.replyToName || '',
        replyToEmail: cfg.replyToEmail || '',
        categorySenders: { ...(cfg.categorySenders || {}) },
        routing: { ...(cfg.routing || {}) },
        brevo: { ...cfg.brevo, apiKey: '' },
        gmail: { ...cfg.gmail, oauthClientSecret: '' },
      });
    }
    if (overview?.queueConfig && !queueForm) {
      setQueueForm(overview.queueConfig);
    }
  }, [cfg, overview?.queueConfig, form, queueForm]);

  const verifyMutation = useMutation({
    mutationFn: adminApi.verifyEmailProviders,
    onSuccess: (res) => {
      const bOk = res.status?.brevo?.reachable;
      const gOk = res.status?.gmail?.reachable;
      toast.success(
        `Brevo REST API: ${bOk ? 'Connected' : res.status?.brevo?.status} · Gmail API: ${gOk ? 'Connected' : res.status?.gmail?.status}`
      );
      queryClient.invalidateQueries({ queryKey: ['admin-email-overview'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (isLoading || !form) {
    return <Card className="p-6 text-sm">Loading Email Studio &amp; HTTPS API providers...</Card>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Mail className="h-5 w-5 text-[var(--accent-primary)]" />
            Email Studio, HTTPS APIs &amp; Automation
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Render-compatible Brevo REST API v3 &amp; Gmail API delivery, centralized sender hierarchy, priority batch queues, and visual Email Studio.
          </p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          loading={verifyMutation.isPending}
          onClick={() => verifyMutation.mutate()}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Verify HTTPS APIs
        </Button>
      </div>

      <Tabs defaultValue="dashboard">
        <TabsList className="flex flex-wrap h-auto gap-1">
          <TabsTrigger value="dashboard">Dashboard &amp; Logs</TabsTrigger>
          <TabsTrigger value="providers">Providers, Senders &amp; Queue</TabsTrigger>
          <TabsTrigger value="studio">Email Studio</TabsTrigger>
          <TabsTrigger value="campaigns">Campaigns</TabsTrigger>
          <TabsTrigger value="automations">Automations</TabsTrigger>
        </TabsList>

        <TabsContent value="dashboard">
          <EmailDashboardTab overview={overview} />
        </TabsContent>

        <TabsContent value="providers">
          <EmailProvidersTab
            overview={overview}
            cfg={cfg}
            form={form}
            setForm={setForm}
            queueForm={queueForm || overview?.queueConfig || {}}
            setQueueForm={setQueueForm}
          />
        </TabsContent>

        <TabsContent value="studio">
          <EmailStudioTab
            templatesData={templatesData}
            initialBranding={overview?.branding || templatesData?.branding}
          />
        </TabsContent>

        <TabsContent value="campaigns">
          <EmailCampaignsTab overview={overview} templatesData={templatesData} cfg={cfg} />
        </TabsContent>

        <TabsContent value="automations">
          <EmailAutomationsTab rules={automationsData?.rules || []} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
