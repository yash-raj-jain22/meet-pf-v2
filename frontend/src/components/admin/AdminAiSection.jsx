import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Cpu, RefreshCw, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import { adminApi } from '@/api/endpoints';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge, Card, Skeleton } from '@/components/ui/surfaces';

const FEATURE_LABELS = {
  meeting_summary: 'Post-Meeting Summaries & Action Items',
  transcript_qa: 'Transcript Q&A',
  meeting_assistant: 'Live Meeting Assistant',
  chat_assistant: 'Chat Highlights & Replies',
  document_analysis: 'Meeting Document Analysis',
};

const GROQ_MODELS = [
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
  'allam-2-7b',
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
];

const GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.0-flash',
];

export function AdminAiSection() {
  const queryClient = useQueryClient();
  const [days, setDays] = useState(30);
  const [form, setForm] = useState(null);
  const [testResults, setTestResults] = useState({});
  const [liveGroqModels, setLiveGroqModels] = useState([]);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-ai-config', days],
    queryFn: () => adminApi.aiConfig(days),
  });

  useEffect(() => {
    if (data?.config && !form) {
      setForm({
        defaultProvider: data.config.defaultProvider || 'groq',
        fallbackProvider: data.config.fallbackProvider || 'none',
        timeoutMs: data.config.timeoutMs || 20000,
        maxRetries: data.config.maxRetries ?? 1,
        dailyRequestLimit: data.config.dailyRequestLimit || 500,
        groq: {
          enabled: Boolean(data.config.groq?.enabled),
          model: data.config.groq?.model || 'openai/gpt-oss-20b',
          costPer1MTokensUsd: data.config.groq?.costPer1MTokensUsd || 0,
          apiKey: '',
          clearApiKey: false,
        },
        gemini: {
          enabled: Boolean(data.config.gemini?.enabled),
          model: data.config.gemini?.model || 'gemini-2.5-flash',
          costPer1MTokensUsd: data.config.gemini?.costPer1MTokensUsd || 0,
          apiKey: '',
          clearApiKey: false,
        },
        routing: JSON.parse(JSON.stringify(data.config.routing || {})),
      });
    }
  }, [data?.config, form]);

  const saveMutation = useMutation({
    mutationFn: () => adminApi.saveAiConfig(form),
    onSuccess: (res) => {
      toast.success('AI provider configuration saved (API keys encrypted)');
      setForm((prev) => ({
        ...prev,
        defaultProvider: res.config.defaultProvider,
        fallbackProvider: res.config.fallbackProvider,
        groq: { ...prev.groq, apiKey: '', clearApiKey: false },
        gemini: { ...prev.gemini, apiKey: '', clearApiKey: false },
      }));
      queryClient.invalidateQueries({ queryKey: ['admin-ai-config'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const testMutation = useMutation({
    mutationFn: (provider) =>
      adminApi.testAiProvider(provider, {
        apiKey: form?.[provider]?.apiKey?.trim() || undefined,
        model: form?.[provider]?.model?.trim() || undefined,
      }),
    onSuccess: (res, provider) => {
      const ok = Boolean(res.result?.ok || res.result?.reachable);
      const normalized = { ...res.result, ok };
      setTestResults((prev) => ({ ...prev, [provider]: normalized }));
      if (provider === 'groq' && Array.isArray(res.result?.availableModels) && res.result.availableModels.length > 0) {
        setLiveGroqModels(res.result.availableModels);
      }
      if (ok) {
        if (res.result?.model && form?.[provider]?.model !== res.result.model) {
          setForm((prev) => ({
            ...prev,
            [provider]: { ...prev[provider], model: res.result.model },
          }));
        }
        toast.success(`${provider.toUpperCase()} verified (${res.result.model || 'ok'} · ${res.result.latencyMs || 0}ms)`);
      } else {
        toast.error(res.result?.message || `${provider} connection test failed`);
      }
    },
    onError: (err, provider) => {
      setTestResults((prev) => ({
        ...prev,
        [provider]: { ok: false, message: getApiErrorMessage(err) },
      }));
      toast.error(getApiErrorMessage(err));
    },
  });

  if (isLoading || !form) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  const cfg = data.config;
  const mon = data.monitoring || {};
  const byProvider = mon.byProvider || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[var(--accent-primary)]" />
            AI Provider Governance (Groq &amp; Gemini)
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Encrypted server-side AI credentials, automatic transient-failure fallback, per-feature routing, and usage limits.
          </p>
        </div>
        <Button loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
          Save AI Settings
        </Button>
      </div>

      {/* Global Routing & Safety Limits */}
      <Card className="p-5 space-y-4">
        <h3 className="text-sm font-semibold">Global Defaults &amp; Guardrails</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)] font-medium">Default Provider</label>
            <select
              value={form.defaultProvider}
              onChange={(e) => setForm((p) => ({ ...p, defaultProvider: e.target.value }))}
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5"
            >
              <option value="groq">Groq</option>
              <option value="gemini">Google Gemini</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[var(--text-secondary)] font-medium">Transient Fallback</label>
            <select
              value={form.fallbackProvider}
              onChange={(e) => setForm((p) => ({ ...p, fallbackProvider: e.target.value }))}
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5"
            >
              <option value="none">None (Local Extractive Only)</option>
              <option value="gemini" disabled={form.defaultProvider === 'gemini'}>
                Google Gemini
              </option>
              <option value="groq" disabled={form.defaultProvider === 'groq'}>
                Groq
              </option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[var(--text-secondary)] font-medium">Timeout (ms)</label>
            <Input
              type="number"
              min={3000}
              max={60000}
              value={form.timeoutMs}
              onChange={(e) => setForm((p) => ({ ...p, timeoutMs: Number(e.target.value) }))}
              className="h-9 text-xs"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[var(--text-secondary)] font-medium">Max Retries</label>
            <Input
              type="number"
              min={0}
              max={3}
              value={form.maxRetries}
              onChange={(e) => setForm((p) => ({ ...p, maxRetries: Number(e.target.value) }))}
              className="h-9 text-xs"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[var(--text-secondary)] font-medium">Daily Request Cap</label>
            <Input
              type="number"
              min={10}
              max={50000}
              value={form.dailyRequestLimit}
              onChange={(e) => setForm((p) => ({ ...p, dailyRequestLimit: Number(e.target.value) }))}
              className="h-9 text-xs"
            />
          </div>
        </div>
        <p className="text-[11px] text-[var(--text-muted)]">
          Fallback triggers only on transient errors (timeouts, rate limits, 5xx outages) — never on malformed credentials or bad inputs. Users who disable External AI in Privacy Settings always use local extractive summarization.
        </p>
      </Card>

      {/* Provider Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[
          {
            key: 'groq',
            title: 'Groq Cloud Inference',
            models: GROQ_MODELS,
            cfgMeta: cfg.groq,
          },
          {
            key: 'gemini',
            title: 'Google Gemini API',
            models: GEMINI_MODELS,
            cfgMeta: cfg.gemini,
          },
        ].map((provider) => {
          const draft = form[provider.key];
          const testRes = testResults[provider.key];
          return (
            <Card key={provider.key} className="p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-[var(--accent-primary)]" />
                  <h3 className="text-sm font-semibold">{provider.title}</h3>
                  <Badge variant={provider.cfgMeta?.hasApiKey ? 'success' : 'warning'}>
                    {provider.cfgMeta?.hasApiKey ? provider.cfgMeta.apiKeyMasked : 'No Key Set'}
                  </Badge>
                </div>
                <Switch
                  checked={draft.enabled}
                  onCheckedChange={(checked) =>
                    setForm((p) => ({
                      ...p,
                      [provider.key]: { ...p[provider.key], enabled: checked },
                    }))
                  }
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="space-y-1">
                  <label className="text-[var(--text-secondary)]">Model</label>
                  <Input
                    list={`${provider.key}-models`}
                    value={draft.model}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        [provider.key]: { ...p[provider.key], model: e.target.value },
                      }))
                    }
                    className="h-9 text-xs"
                  />
                  <datalist id={`${provider.key}-models`}>
                    {[...new Set([...(provider.key === 'groq' ? liveGroqModels : []), ...provider.models])].map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>

                <div className="space-y-1">
                  <label className="text-[var(--text-secondary)]">Cost Estimate ($ / 1M tokens)</label>
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    value={draft.costPer1MTokensUsd}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        [provider.key]: {
                          ...p[provider.key],
                          costPer1MTokensUsd: Number(e.target.value),
                        },
                      }))
                    }
                    className="h-9 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5 text-xs">
                <label className="text-[var(--text-secondary)]">
                  API Key (leave blank to preserve saved encrypted key)
                </label>
                <Input
                  type="password"
                  value={draft.apiKey}
                  placeholder={provider.cfgMeta?.hasApiKey ? '•••••••• (saved encrypted)' : 'Enter API key...'}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      [provider.key]: {
                        ...p[provider.key],
                        apiKey: e.target.value,
                        clearApiKey: false,
                      },
                    }))
                  }
                  className="h-9 text-xs font-mono"
                />
                {provider.cfgMeta?.hasApiKey && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.clearApiKey}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          [provider.key]: { ...p[provider.key], clearApiKey: e.target.checked, apiKey: '' },
                        }))
                      }
                    />
                    Clear stored encrypted key on save
                  </label>
                )}
              </div>

              <div className="flex items-center justify-between pt-1">
                <Button
                  size="xs"
                  variant="outline"
                  loading={testMutation.isPending && testMutation.variables === provider.key}
                  onClick={() => testMutation.mutate(provider.key)}
                >
                  <RefreshCw className="h-3 w-3" />
                  Test {provider.key.toUpperCase()}
                </Button>
                {testRes && (
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] ${
                      testRes.ok ? 'text-[var(--success)]' : 'text-[var(--danger)]'
                    }`}
                  >
                    {testRes.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
                    {testRes.ok ? `Connected (${testRes.latencyMs || 0}ms)` : testRes.message}
                  </span>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {/* Per-Feature Routing Matrix */}
      <Card className="p-5 space-y-3">
        <h3 className="text-sm font-semibold">Feature Provider Routing</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
              <tr>
                <th className="py-2 pr-4 font-medium">AI Feature</th>
                <th className="py-2 px-3 font-medium">Primary Provider</th>
                <th className="py-2 pl-3 font-medium">Fallback</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {Object.entries(FEATURE_LABELS).map(([fKey, label]) => {
                const route = form.routing?.[fKey] || { provider: 'default', fallback: 'default' };
                return (
                  <tr key={fKey}>
                    <td className="py-2.5 pr-4 font-medium">{label}</td>
                    <td className="py-2.5 px-3">
                      <select
                        value={route.provider || 'default'}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            routing: {
                              ...p.routing,
                              [fKey]: { ...route, provider: e.target.value },
                            },
                          }))
                        }
                        className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
                      >
                        <option value="default">Use Global Default ({form.defaultProvider})</option>
                        <option value="groq">Groq</option>
                        <option value="gemini">Google Gemini</option>
                      </select>
                    </td>
                    <td className="py-2.5 pl-3">
                      <select
                        value={route.fallback || 'default'}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            routing: {
                              ...p.routing,
                              [fKey]: { ...route, fallback: e.target.value },
                            },
                          }))
                        }
                        className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
                      >
                        <option value="default">Use Global Fallback ({form.fallbackProvider})</option>
                        <option value="none">None</option>
                        <option value="groq">Groq</option>
                        <option value="gemini">Google Gemini</option>
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* AI Usage & Error Monitoring */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">AI Request Monitoring</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Database-recorded requests, fallback activations, token usage, and recent errors.
            </p>
          </div>
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
          >
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl bg-[var(--bg-canvas)] p-3">
            <div className="text-[var(--text-muted)]">Fallback Recoveries</div>
            <div className="text-lg font-semibold mt-0.5">{mon.fallbackCount ?? 0}</div>
          </div>
          <div className="rounded-xl bg-[var(--bg-canvas)] p-3">
            <div className="text-[var(--text-muted)]">Total Logged Calls</div>
            <div className="text-lg font-semibold mt-0.5">
              {byProvider.reduce((a, b) => a + (b.requests || 0), 0)}
            </div>
          </div>
          <div className="rounded-xl bg-[var(--bg-canvas)] p-3">
            <div className="text-[var(--text-muted)]">Total Tokens Recorded</div>
            <div className="text-lg font-semibold mt-0.5">
              {byProvider.reduce((a, b) => a + (b.totalTokens || 0), 0).toLocaleString()}
            </div>
          </div>
        </div>

        {byProvider.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                <tr>
                  <th className="py-2">Provider</th>
                  <th className="py-2">Outcome</th>
                  <th className="py-2">Requests</th>
                  <th className="py-2">Tokens</th>
                  <th className="py-2">Est. Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {byProvider.map((row, idx) => (
                  <tr key={idx}>
                    <td className="py-2 font-medium capitalize">{row._id?.provider || 'unknown'}</td>
                    <td className="py-2">
                      <Badge
                        variant={
                          row._id?.status === 'failed'
                            ? 'danger'
                            : row._id?.status === 'fallback_success'
                              ? 'warning'
                              : 'success'
                        }
                      >
                        {row._id?.status}
                      </Badge>
                    </td>
                    <td className="py-2 font-mono">{row.requests}</td>
                    <td className="py-2 font-mono">{(row.totalTokens || 0).toLocaleString()}</td>
                    <td className="py-2 font-mono">${Number(row.estimatedCostUsd || 0).toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {(mon.recentErrors || []).length > 0 && (
          <div className="space-y-1.5 text-xs">
            <div className="font-semibold text-[var(--danger)]">Recent AI Provider Errors</div>
            {mon.recentErrors.map((err) => (
              <div key={err._id} className="rounded-lg bg-[var(--danger-soft)]/60 p-2.5 flex justify-between gap-3">
                <span className="truncate">
                  <strong>{err.provider}</strong> ({err.feature}) — {err.errorMessage}
                </span>
                <span className="text-[var(--text-muted)] shrink-0">
                  {new Date(err.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
