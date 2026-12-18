import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  History,
  Plus,
  Save,
  Scale,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Badge, Card } from '@/components/ui/surfaces';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

const SLUG_LABELS = {
  'privacy-policy': 'Privacy Policy',
  terms: 'Terms & Conditions',
  'recording-policy': 'Recording Policy',
  'cookie-policy': 'Cookie Policy',
  'data-deletion': 'Data Deletion',
  'acceptable-use': 'Acceptable Use',
  contact: 'Contact & Legal Info',
};

const SLUG_ROUTES = {
  'privacy-policy': '/privacy-policy',
  terms: '/terms',
  'recording-policy': '/recording-policy',
  'cookie-policy': '/cookie-policy',
  'data-deletion': '/data-deletion',
  'acceptable-use': '/acceptable-use',
  contact: '/legal/contact',
};

function toDateInputValue(d) {
  if (!d) return new Date().toISOString().slice(0, 10);
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return new Date().toISOString().slice(0, 10);
  return dt.toISOString().slice(0, 10);
}

function bumpPatchVersion(ver = '1.0.0') {
  const parts = String(ver).split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
  }
  return `${ver}-rev`;
}

export function AdminLegalSection() {
  const queryClient = useQueryClient();

  const [selectedSlug, setSelectedSlug] = useState('privacy-policy');
  const [editingRevisionId, setEditingRevisionId] = useState(null);
  const [creatingNewVersion, setCreatingNewVersion] = useState(false);

  // Legal Settings Form State
  const [settingsForm, setSettingsForm] = useState({
    applicationName: '',
    legalEntityName: '',
    contactEmail: '',
    privacyEmail: '',
    supportEmail: '',
    countryOfOperation: '',
    governingLaw: '',
  });

  // Document Revision Form State
  const [docForm, setDocForm] = useState({
    title: '',
    summary: '',
    version: '1.0.1',
    effectiveDate: '',
    lastUpdatedDate: '',
    changeNote: '',
    sections: [],
  });

  const [acceptanceQuery, setAcceptanceQuery] = useState('');
  const [publishConfirm, setPublishConfirm] = useState(null);

  const { data: legalData, isLoading } = useQuery({
    queryKey: ['admin-legal-overview'],
    queryFn: adminApi.legalOverview,
  });

  const { data: acceptancesData, isLoading: loadingAcceptances } = useQuery({
    queryKey: ['admin-legal-acceptances', acceptanceQuery],
    queryFn: () => adminApi.legalAcceptances({ q: acceptanceQuery }),
  });

  useEffect(() => {
    if (legalData?.settings) {
      setSettingsForm({
        applicationName: legalData.settings.applicationName || 'Meridian',
        legalEntityName: legalData.settings.legalEntityName || '',
        contactEmail: legalData.settings.contactEmail || '',
        privacyEmail: legalData.settings.privacyEmail || '',
        supportEmail: legalData.settings.supportEmail || '',
        countryOfOperation: legalData.settings.countryOfOperation || '',
        governingLaw: legalData.settings.governingLaw || '',
      });
    }
  }, [legalData?.settings]);

  const revisions = legalData?.documentsBySlug?.[selectedSlug] || [];
  const activeRevision = revisions.find((r) => r.isPublished) || revisions[0] || null;

  const loadRevisionIntoEditor = (rev, asNewVersion = false) => {
    if (!rev) return;
    setCreatingNewVersion(asNewVersion);
    setEditingRevisionId(asNewVersion ? null : rev.id);
    setDocForm({
      title: rev.rawTitle || rev.title || '',
      summary: rev.rawSummary || rev.summary || '',
      version: asNewVersion ? bumpPatchVersion(rev.version) : rev.version,
      effectiveDate: toDateInputValue(rev.effectiveDate),
      lastUpdatedDate: toDateInputValue(asNewVersion ? new Date() : rev.lastUpdatedDate),
      changeNote: asNewVersion ? '' : rev.changeNote || '',
      sections: (rev.sections || []).map((s) => ({
        id: s.id,
        heading: s.rawHeading || s.heading,
        body: s.rawBody || s.body,
      })),
    });
  };

  useEffect(() => {
    if (activeRevision && !editingRevisionId && !creatingNewVersion) {
      loadRevisionIntoEditor(activeRevision, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSlug, legalData]);

  const refreshLegalQueries = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-legal-overview'] });
    queryClient.invalidateQueries({ queryKey: ['admin-legal-acceptances'] });
    queryClient.invalidateQueries({ queryKey: ['admin-health'] });
    queryClient.invalidateQueries({ queryKey: ['legal-overview'] });
    queryClient.invalidateQueries({ queryKey: ['legal-document'] });
  };

  const saveSettingsMutation = useMutation({
    mutationFn: () => adminApi.updateLegalSettings(settingsForm),
    onSuccess: () => {
      toast.success('Legal & contact settings saved');
      refreshLegalQueries();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const saveRevisionMutation = useMutation({
    mutationFn: async ({ publish }) => {
      const payload = {
        ...docForm,
        sections: docForm.sections.filter((s) => s.id.trim() && s.heading.trim() && s.body.trim()),
      };
      if (creatingNewVersion || !editingRevisionId) {
        return adminApi.createLegalRevision(selectedSlug, { ...payload, publish });
      }
      const updated = await adminApi.updateLegalRevision(editingRevisionId, payload);
      if (publish) {
        return adminApi.publishLegalRevision(editingRevisionId);
      }
      return updated;
    },
    onSuccess: (_res, vars) => {
      toast.success(vars.publish ? 'Revision saved and published' : 'Revision saved');
      setCreatingNewVersion(false);
      refreshLegalQueries();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const togglePublishMutation = useMutation({
    mutationFn: ({ id, publish }) =>
      publish ? adminApi.publishLegalRevision(id) : adminApi.unpublishLegalRevision(id),
    onSuccess: (_res, vars) => {
      toast.success(vars.publish ? 'Revision published' : 'Revision unpublished');
      setPublishConfirm(null);
      refreshLegalQueries();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (isLoading) {
    return <div className="py-12 text-center text-sm text-[var(--text-muted)]">Loading legal management...</div>;
  }

  const orderedSlugs = legalData?.orderedSlugs || Object.keys(SLUG_LABELS);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold flex items-center gap-2">
          <Scale className="h-5 w-5 text-[var(--accent-primary)]" />
          Legal &amp; Compliance Management
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">
          Configure operator details, manage legal document revisions and publishing status, and
          audit user policy acceptance records.
        </p>
      </div>

      {/* Unfilled Placeholders Alert */}
      {legalData?.hasUnfilledPlaceholders && (
        <div className="flex items-start gap-3 rounded-2xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] p-4 text-xs">
          <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--warning)] mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold">
              Pre-Publication Checklist: {legalData.missingFields.length} placeholder field(s) remaining
            </div>
            <p className="text-[var(--text-secondary)]">
              Missing: {legalData.missingFields.map((f) => f.label).join(', ')}. Fill these out
              below so every legal page displays real operator details instead of bracketed
              placeholders.
            </p>
          </div>
        </div>
      )}

      {/* 1. Operator & Contact Settings */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">Contact &amp; Legal Entity Information</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Values here automatically interpolate into all published legal pages and{' '}
              <Link to="/legal/contact" target="_blank" className="text-[var(--accent-primary)] hover:underline">
                /legal/contact
              </Link>
              .
            </p>
          </div>
          {!legalData?.hasUnfilledPlaceholders && (
            <Badge variant="success">
              <CheckCircle2 className="h-3 w-3" />
              All contact fields filled
            </Badge>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveSettingsMutation.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium text-[var(--text-secondary)]">Application Name</label>
            <Input
              value={settingsForm.applicationName}
              onChange={(e) => setSettingsForm((p) => ({ ...p, applicationName: e.target.value }))}
              required
            />
          </div>
          <div className="space-y-1">
            <label className="font-medium text-[var(--text-secondary)]">Owner / Legal Entity Name</label>
            <Input
              value={settingsForm.legalEntityName}
              onChange={(e) => setSettingsForm((p) => ({ ...p, legalEntityName: e.target.value }))}
              required
            />
          </div>
          <div className="space-y-1">
            <label className="font-medium text-[var(--text-secondary)]">Country of Operation</label>
            <Input
              value={settingsForm.countryOfOperation}
              onChange={(e) => setSettingsForm((p) => ({ ...p, countryOfOperation: e.target.value }))}
              required
            />
          </div>
          <div className="space-y-1">
            <label className="font-medium text-[var(--text-secondary)]">Contact Email</label>
            <Input
              value={settingsForm.contactEmail}
              onChange={(e) => setSettingsForm((p) => ({ ...p, contactEmail: e.target.value }))}
              required
            />
          </div>
          <div className="space-y-1">
            <label className="font-medium text-[var(--text-secondary)]">Privacy Contact Email</label>
            <Input
              value={settingsForm.privacyEmail}
              onChange={(e) => setSettingsForm((p) => ({ ...p, privacyEmail: e.target.value }))}
              required
            />
          </div>
          <div className="space-y-1">
            <label className="font-medium text-[var(--text-secondary)]">Support Email</label>
            <Input
              value={settingsForm.supportEmail}
              onChange={(e) => setSettingsForm((p) => ({ ...p, supportEmail: e.target.value }))}
              required
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <label className="font-medium text-[var(--text-secondary)]">Governing Law &amp; Jurisdiction</label>
            <Input
              value={settingsForm.governingLaw}
              onChange={(e) => setSettingsForm((p) => ({ ...p, governingLaw: e.target.value }))}
              required
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" loading={saveSettingsMutation.isPending} className="w-full sm:w-auto">
              <Save className="h-3.5 w-3.5" />
              Save legal details
            </Button>
          </div>
        </form>
      </Card>

      {/* 2. Legal Document Editor & Revision History */}
      <Card className="p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2">
              <FileText className="h-4 w-4 text-[var(--accent-primary)]" />
              Legal Documents &amp; Version History
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Select a policy to inspect version history, create a new version, or publish/unpublish revisions.
            </p>
          </div>
          <Link
            to={SLUG_ROUTES[selectedSlug] || '/privacy-policy'}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-primary)] hover:underline"
          >
            Preview live page
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>

        {/* Document Selector */}
        <div className="flex flex-wrap gap-1.5">
          {orderedSlugs.map((slug) => (
            <button
              key={slug}
              type="button"
              onClick={() => {
                setSelectedSlug(slug);
                setEditingRevisionId(null);
                setCreatingNewVersion(false);
              }}
              className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                selectedSlug === slug
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {SLUG_LABELS[slug] || slug}
            </button>
          ))}
        </div>

        {/* Version History List */}
        <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold flex items-center gap-1.5">
              <History className="h-3.5 w-3.5" />
              Revisions ({revisions.length})
            </span>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => loadRevisionIntoEditor(activeRevision || revisions[0], true)}
            >
              <Plus className="h-3.5 w-3.5" />
              New version draft
            </Button>
          </div>

          <div className="space-y-1.5 max-h-48 overflow-y-auto text-xs">
            {revisions.map((rev) => (
              <div
                key={rev.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
                  editingRevisionId === rev.id && !creatingNewVersion
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]/30'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold">v{rev.version}</span>
                  <Badge variant={rev.isPublished ? 'success' : rev.status === 'archived' ? 'default' : 'warning'}>
                    {rev.isPublished ? 'Published' : rev.status}
                  </Badge>
                  <span className="text-[var(--text-muted)]">
                    Effective {rev.effectiveDateDisplay} · Updated {rev.lastUpdatedDateDisplay}
                  </span>
                  {rev.changeNote && (
                    <span className="text-[var(--text-secondary)]">— {rev.changeNote}</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => loadRevisionIntoEditor(rev, false)}
                  >
                    Edit
                  </Button>
                  {rev.isPublished ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setPublishConfirm({
                          id: rev.id,
                          publish: false,
                          title: `Unpublish ${SLUG_LABELS[selectedSlug]} v${rev.version}?`,
                          description:
                            'Unpublishing removes this live policy until you publish a revision.',
                        })
                      }
                    >
                      Unpublish
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setPublishConfirm({
                          id: rev.id,
                          publish: true,
                          title: `Publish ${SLUG_LABELS[selectedSlug]} v${rev.version}?`,
                          description:
                            'This version becomes publicly live immediately and supersedes the previously published version.',
                        })
                      }
                    >
                      Publish
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Revision Editor */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveRevisionMutation.mutate({ publish: false });
          }}
          className="space-y-4 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
            <span className="font-semibold text-sm">
              {creatingNewVersion
                ? `Drafting new version of ${SLUG_LABELS[selectedSlug]}`
                : `Editing ${SLUG_LABELS[selectedSlug]} (v${docForm.version})`}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="space-y-1 sm:col-span-2">
              <label className="font-medium text-[var(--text-secondary)]">Document Title</label>
              <Input
                value={docForm.title}
                onChange={(e) => setDocForm((p) => ({ ...p, title: e.target.value }))}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-[var(--text-secondary)]">Version</label>
              <Input
                value={docForm.version}
                onChange={(e) => setDocForm((p) => ({ ...p, version: e.target.value }))}
                className="font-mono"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-[var(--text-secondary)]">Change Note</label>
              <Input
                value={docForm.changeNote}
                onChange={(e) => setDocForm((p) => ({ ...p, changeNote: e.target.value }))}
                placeholder="What changed?"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-medium text-[var(--text-secondary)]">Effective Date</label>
              <Input
                type="date"
                value={docForm.effectiveDate}
                onChange={(e) => setDocForm((p) => ({ ...p, effectiveDate: e.target.value }))}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-[var(--text-secondary)]">Last Updated Date</label>
              <Input
                type="date"
                value={docForm.lastUpdatedDate}
                onChange={(e) => setDocForm((p) => ({ ...p, lastUpdatedDate: e.target.value }))}
                required
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-medium text-[var(--text-secondary)]">Introduction / Summary</label>
            <Textarea
              rows={2}
              value={docForm.summary}
              onChange={(e) => setDocForm((p) => ({ ...p, summary: e.target.value }))}
              required
            />
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="font-semibold text-[var(--text-secondary)]">
                Document Sections ({docForm.sections.length})
              </label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setDocForm((p) => ({
                    ...p,
                    sections: [
                      ...p.sections,
                      {
                        id: `section-${p.sections.length + 1}`,
                        heading: `${p.sections.length + 1}. New Section`,
                        body: '',
                      },
                    ],
                  }))
                }
              >
                <Plus className="h-3.5 w-3.5" />
                Add section
              </Button>
            </div>

            {docForm.sections.map((sec, idx) => (
              <div
                key={idx}
                className="space-y-2 rounded-xl border border-[var(--border-subtle)] p-3.5 bg-[var(--bg-canvas)]/40"
              >
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                  <Input
                    value={sec.id}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDocForm((p) => ({
                        ...p,
                        sections: p.sections.map((s, i) => (i === idx ? { ...s, id: val } : s)),
                      }));
                    }}
                    placeholder="anchor-id"
                    className="sm:col-span-3 font-mono text-xs"
                    required
                  />
                  <Input
                    value={sec.heading}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDocForm((p) => ({
                        ...p,
                        sections: p.sections.map((s, i) => (i === idx ? { ...s, heading: val } : s)),
                      }));
                    }}
                    placeholder="Section heading"
                    className="sm:col-span-8"
                    required
                  />
                  <div className="sm:col-span-1 flex justify-end">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={docForm.sections.length <= 1}
                      onClick={() =>
                        setDocForm((p) => ({
                          ...p,
                          sections: p.sections.filter((_, i) => i !== idx),
                        }))
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                    </Button>
                  </div>
                </div>
                <Textarea
                  rows={5}
                  value={sec.body}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDocForm((p) => ({
                      ...p,
                      sections: p.sections.map((s, i) => (i === idx ? { ...s, body: val } : s)),
                    }));
                  }}
                  placeholder="Section body (separate paragraphs with blank lines; start bullet items with '- ')"
                  required
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="submit" variant="secondary" loading={saveRevisionMutation.isPending}>
              <Save className="h-3.5 w-3.5" />
              {creatingNewVersion ? 'Save as Draft' : 'Save Revision'}
            </Button>
            <Button
              type="button"
              loading={saveRevisionMutation.isPending}
              onClick={() => saveRevisionMutation.mutate({ publish: true })}
            >
              <Send className="h-3.5 w-3.5" />
              {creatingNewVersion ? 'Create & Publish Version' : 'Save & Publish'}
            </Button>
          </div>
        </form>
      </Card>

      {/* 3. Policy Acceptance Records */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">User Policy Acceptance Records</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Protected audit records showing which registered users accepted which Terms and
              Privacy versions (active Terms v{acceptancesData?.requiredVersions?.terms || '1.0.0'},
              Privacy v{acceptancesData?.requiredVersions?.privacy || '1.0.0'}).
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <Input
              value={acceptanceQuery}
              onChange={(e) => setAcceptanceQuery(e.target.value)}
              placeholder="Search user name or email..."
              className="pl-8 h-9 text-xs"
            />
          </div>
        </div>

        {loadingAcceptances ? (
          <div className="py-6 text-center text-xs text-[var(--text-muted)]">
            Loading acceptance records...
          </div>
        ) : (acceptancesData?.records || []).length === 0 ? (
          <div className="py-6 text-center text-xs text-[var(--text-muted)]">
            No policy acceptance records found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                <tr>
                  <th className="py-2 pr-4 font-medium">User</th>
                  <th className="py-2 pr-4 font-medium">Terms</th>
                  <th className="py-2 pr-4 font-medium">Privacy</th>
                  <th className="py-2 pr-4 font-medium">Source</th>
                  <th className="py-2 font-medium">Accepted At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {acceptancesData.records.map((rec) => (
                  <tr key={rec._id}>
                    <td className="py-2.5 pr-4">
                      <div className="font-medium">{rec.userName || 'User'}</div>
                      <div className="text-[var(--text-muted)]">{rec.userEmail}</div>
                    </td>
                    <td className="py-2.5 pr-4 font-mono">v{rec.termsVersion}</td>
                    <td className="py-2.5 pr-4 font-mono">v{rec.privacyVersion}</td>
                    <td className="py-2.5 pr-4">
                      <Badge variant="default">{rec.source}</Badge>
                    </td>
                    <td className="py-2.5 text-[var(--text-muted)]">
                      {new Date(rec.acceptedAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Publish / Unpublish Confirmation Dialog */}
      <Dialog open={Boolean(publishConfirm)} onOpenChange={() => setPublishConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{publishConfirm?.title}</DialogTitle>
            <DialogDescription>{publishConfirm?.description}</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setPublishConfirm(null)}>
              Cancel
            </Button>
            <Button
              loading={togglePublishMutation.isPending}
              onClick={() => togglePublishMutation.mutate(publishConfirm)}
            >
              Confirm
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
