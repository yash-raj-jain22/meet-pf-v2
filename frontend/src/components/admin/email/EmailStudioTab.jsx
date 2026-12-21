import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Copy,
  Eye,
  History,
  LayoutTemplate,
  Monitor,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Send,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge, Card } from '@/components/ui/surfaces';

const BLOCK_CATALOG = [
  { type: 'header', label: 'Header' },
  { type: 'logo_brand', label: 'Logo & Brand' },
  { type: 'hero', label: 'Hero Section' },
  { type: 'heading', label: 'Heading' },
  { type: 'paragraph', label: 'Paragraph' },
  { type: 'image', label: 'Image' },
  { type: 'cta_button', label: 'CTA Button' },
  { type: 'divider', label: 'Divider' },
  { type: 'spacer', label: 'Spacer' },
  { type: 'two_column', label: '2 Columns' },
  { type: 'three_column', label: '3 Columns' },
  { type: 'feature_grid', label: 'Feature Grid' },
  { type: 'bullet_list', label: 'Bullet List' },
  { type: 'numbered_list', label: 'Numbered List' },
  { type: 'quote', label: 'Quote' },
  { type: 'social_links', label: 'Social Links' },
  { type: 'contact_details', label: 'Contact Details' },
  { type: 'footer', label: 'Footer' },
  { type: 'unsubscribe', label: 'Unsubscribe' },
  { type: 'custom_html', label: 'Custom HTML' },
];

const DEFAULT_BLOCK_DATA = {
  header: { eyebrow: 'Meridian Update', title: '{{title}}', align: 'left' },
  logo_brand: { brandName: '{{application.name}}', tagline: 'Private Video Conferencing', logoWidthPx: 32 },
  hero: {
    eyebrow: 'Announcement',
    title: 'New Release Highlights',
    subtitle: 'Faster room startup, HTTPS email delivery, and personal cloud recordings.',
    buttonLabel: 'Open Dashboard',
    buttonUrl: '{{dashboardUrl}}',
  },
  heading: { text: 'Section Heading', level: 'h2' },
  paragraph: { text: 'Hi {{user.name}}, write clear, concise email copy here.' },
  image: { src: 'https://placehold.co/600x240/png', alt: 'Meridian preview', width: 520, linkUrl: '' },
  cta_button: { label: 'Open Workspace', url: '{{dashboardUrl}}', align: 'left', bgColor: '#2563EB' },
  divider: { color: '#E2E8F0' },
  spacer: { heightPx: 18 },
  two_column: {
    leftTitle: 'Instant Meetings',
    leftBody: 'Launch a room in one click with device diagnostics.',
    rightTitle: 'Your Cloud Storage',
    rightBody: 'Save recordings directly to Google Drive, OneDrive, or Dropbox.',
  },
  three_column: {
    items: [
      { title: 'Video', body: 'Adaptive studio layouts' },
      { title: 'Audio', body: 'Noise suppression & live captions' },
      { title: 'Privacy', body: 'Host-controlled permissions' },
    ],
  },
  feature_grid: {
    title: 'Key Improvements',
    items: [
      { heading: 'Reliable Presence', description: 'LiveKit-backed tab disconnect & recovery.' },
      { heading: 'HTTPS Email APIs', description: 'High-priority OTP and queued campaigns.' },
    ],
  },
  bullet_list: { items: ['First update item', 'Second update item'] },
  numbered_list: { items: ['Step one', 'Step two'] },
  quote: { text: 'Simple outside the meeting, powerful inside.', author: 'Meridian Team' },
  social_links: { items: [{ label: 'Website', url: '{{dashboardUrl}}' }] },
  contact_details: { email: '{{application.supportEmail}}', website: '{{dashboardUrl}}', note: 'Need help? Contact support.' },
  footer: { text: 'Sent by {{application.name}}.', legalNote: '' },
  unsubscribe: { text: 'Want to adjust what you receive?', linkLabel: 'Manage preferences', linkUrl: '{{unsubscribeUrl}}' },
  custom_html: { html: '<p style="font-size:13px;">Custom sanitized HTML block</p>' },
};

const QUICK_VARIABLES = [
  '{{user.name}}',
  '{{user.email}}',
  '{{otp.code}}',
  '{{meeting.title}}',
  '{{meeting.url}}',
  '{{meeting.date}}',
  '{{meeting.time}}',
  '{{meeting.host}}',
  '{{recording.url}}',
  '{{application.name}}',
  '{{application.supportEmail}}',
  '{{unsubscribeUrl}}',
];

function createBlock(type) {
  return {
    id: `blk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type,
    ...JSON.parse(JSON.stringify(DEFAULT_BLOCK_DATA[type] || {})),
  };
}

export function EmailStudioTab({ templatesData, initialBranding }) {
  const queryClient = useQueryClient();
  const templates = templatesData?.templates || [];

  const [catFilter, setCatFilter] = useState('all');
  const [searchQ, setSearchQ] = useState('');
  const [activeKey, setActiveKey] = useState('welcome');
  const [editorMode, setEditorMode] = useState('visual'); // 'visual' | 'html' | 'preview' | 'branding'
  const [previewWidth, setPreviewWidth] = useState('desktop'); // 'desktop' | 'mobile' | 'full'

  const [draft, setDraft] = useState(null);
  const [selectedBlockId, setSelectedBlockId] = useState(null);
  const [dragIndex, setDragIndex] = useState(null);
  const [previewResult, setPreviewResult] = useState(null);
  const [brandingDraft, setBrandingDraft] = useState(initialBranding || null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newTplName, setNewTplName] = useState('');
  const [newTplCategory, setNewTplCategory] = useState('newsletter');
  const [testTo, setTestTo] = useState('');

  useEffect(() => {
    if (initialBranding && !brandingDraft) {
      setBrandingDraft(initialBranding);
    }
  }, [initialBranding, brandingDraft]);

  const activeTemplate = templates.find((t) => t.key === activeKey) || templates[0] || null;

  useEffect(() => {
    if (activeTemplate) {
      setDraft({
        name: activeTemplate.name,
        category: activeTemplate.category,
        stylePreset: activeTemplate.stylePreset || 'minimal_clean',
        subject: activeTemplate.subject,
        previewText: activeTemplate.previewText || '',
        htmlBody: activeTemplate.htmlBody || '',
        textBody: activeTemplate.textBody || '',
        blocks: Array.isArray(activeTemplate.blocks) ? activeTemplate.blocks : [],
        useGlobalHeader: activeTemplate.useGlobalHeader !== false,
        useGlobalFooter: activeTemplate.useGlobalFooter !== false,
        senderOverrideEnabled: Boolean(activeTemplate.senderOverrideEnabled),
        senderName: activeTemplate.senderName || '',
        senderEmail: activeTemplate.senderEmail || '',
        replyToEmail: activeTemplate.replyToEmail || '',
        status: activeTemplate.status || 'published',
        enabled: activeTemplate.enabled !== false,
      });
      setSelectedBlockId(activeTemplate.blocks?.[0]?.id || null);
      setPreviewResult(null);
    }
  }, [activeTemplate?.key, activeTemplate?.updatedAt]);

  const filteredTemplates = templates.filter((t) => {
    if (catFilter !== 'all' && t.category !== catFilter) return false;
    if (searchQ.trim()) {
      const hay = `${t.name} ${t.key} ${t.subject}`.toLowerCase();
      if (!hay.includes(searchQ.trim().toLowerCase())) return false;
    }
    return true;
  });

  const saveMutation = useMutation({
    mutationFn: ({ status, note }) =>
      adminApi.updateEmailTemplate(activeTemplate.key, {
        ...draft,
        status: status || draft.status,
        versionNote: note || (status === 'published' ? 'Published update' : 'Draft saved'),
        compileBlocks: editorMode === 'visual' && draft.blocks?.length > 0,
      }),
    onSuccess: (res) => {
      toast.success(
        res.template.status === 'published'
          ? `Published ${res.template.name} (v${res.template.version})`
          : `Saved draft for ${res.template.name}`
      );
      queryClient.invalidateQueries({ queryKey: ['admin-email-templates'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      adminApi.createEmailTemplate({
        name: newTplName.trim(),
        category: newTplCategory,
        subject: `${newTplName.trim()} — {{application.name}}`,
        blocks: [createBlock('header'), createBlock('paragraph'), createBlock('cta_button')],
        status: 'draft',
      }),
    onSuccess: (res) => {
      toast.success(`Created template "${res.template.name}"`);
      setCreateOpen(false);
      setNewTplName('');
      setActiveKey(res.template.key);
      queryClient.invalidateQueries({ queryKey: ['admin-email-templates'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const duplicateMutation = useMutation({
    mutationFn: (key) => adminApi.duplicateEmailTemplate(key),
    onSuccess: (res) => {
      toast.success(`Duplicated as ${res.template.name}`);
      setActiveKey(res.template.key);
      queryClient.invalidateQueries({ queryKey: ['admin-email-templates'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: (key) => adminApi.deleteEmailTemplate(key),
    onSuccess: () => {
      toast.success('Custom template deleted');
      setActiveKey('welcome');
      queryClient.invalidateQueries({ queryKey: ['admin-email-templates'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const runPreview = async () => {
    if (!activeTemplate || !draft) return;
    try {
      const res = await adminApi.previewEmailTemplate(activeTemplate.key, {
        overrides: {
          subject: draft.subject,
          previewText: draft.previewText,
          stylePreset: draft.stylePreset,
          useGlobalHeader: draft.useGlobalHeader,
          useGlobalFooter: draft.useGlobalFooter,
          blocks: editorMode === 'html' ? [] : draft.blocks,
          htmlBody: editorMode === 'html' ? draft.htmlBody : undefined,
          textBody: draft.textBody,
        },
      });
      setPreviewResult(res);
      setEditorMode('preview');
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const selectedBlock = (draft?.blocks || []).find((b) => b.id === selectedBlockId) || null;

  const updateBlock = (blockId, patch) => {
    setDraft((prev) => ({
      ...prev,
      blocks: (prev.blocks || []).map((b) => (b.id === blockId ? { ...b, ...patch } : b)),
    }));
  };

  const moveBlock = (fromIdx, toIdx) => {
    if (toIdx < 0 || toIdx >= (draft?.blocks || []).length || fromIdx === toIdx) return;
    setDraft((prev) => {
      const next = [...(prev.blocks || [])];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return { ...prev, blocks: next };
    });
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT PANE: Template Library & Global Header/Footer */}
        <Card className="lg:col-span-3 p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold flex items-center gap-1.5">
              <LayoutTemplate className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Templates ({filteredTemplates.length})
            </span>
            <Button size="sm" variant="secondary" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3 w-3" />
              New
            </Button>
          </div>

          <Input
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Search templates..."
            className="h-8 text-xs"
          />

          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
          >
            <option value="all">All categories</option>
            <option value="otp">Authentication / OTP</option>
            <option value="security">Security</option>
            <option value="transactional">Transactional &amp; Recording</option>
            <option value="meeting_reminder">Meetings &amp; Reminders</option>
            <option value="newsletter">Newsletter</option>
            <option value="app_update">Application Updates</option>
          </select>

          <div className="max-h-[420px] overflow-y-auto space-y-1 pr-1">
            {filteredTemplates.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setActiveKey(t.key);
                  if (editorMode === 'branding') setEditorMode('visual');
                }}
                className={`w-full rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer ${
                  activeTemplate?.key === t.key
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] font-semibold'
                    : 'hover:bg-[var(--bg-surface-subtle)]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate">{t.name}</span>
                  <Badge variant={t.status === 'draft' ? 'warning' : 'default'} className="text-[9px]">
                    {t.status || 'published'}
                  </Badge>
                </div>
                <div className="text-[10px] text-[var(--text-muted)] truncate">
                  {t.category} · v{t.version || 1}
                </div>
              </button>
            ))}
          </div>

          <Button
            type="button"
            variant={editorMode === 'branding' ? 'default' : 'outline'}
            size="sm"
            className="w-full"
            onClick={() => setEditorMode('branding')}
          >
            <Palette className="h-3.5 w-3.5" />
            Global Header &amp; Footer Manager
          </Button>
        </Card>

        {/* CENTER PANE: Visual Editor / HTML Source / Responsive Preview / Branding */}
        <Card className="lg:col-span-6 p-4 space-y-3">
          {editorMode === 'branding' && brandingDraft ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">Global Email Header &amp; Footer</h3>
                <Badge variant="accent">Inherited by templates</Badge>
              </div>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Future updates apply to templates inheriting global branding; historical sent campaigns preserve their snapshotted header &amp; footer.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[var(--text-secondary)]">Brand Name</label>
                  <Input
                    value={brandingDraft.brandName || ''}
                    onChange={(e) => setBrandingDraft({ ...brandingDraft, brandName: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[var(--text-secondary)]">Logo Image URL (https://)</label>
                  <Input
                    value={brandingDraft.logoUrl || ''}
                    onChange={(e) => setBrandingDraft({ ...brandingDraft, logoUrl: e.target.value })}
                    placeholder="https://..."
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[var(--text-secondary)]">Accent Color</label>
                  <Input
                    value={brandingDraft.accentColor || '#2563EB'}
                    onChange={(e) => setBrandingDraft({ ...brandingDraft, accentColor: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[var(--text-secondary)]">Canvas Background</label>
                  <Input
                    value={brandingDraft.canvasBgColor || '#F8FAFC'}
                    onChange={(e) => setBrandingDraft({ ...brandingDraft, canvasBgColor: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[var(--text-secondary)]">Support Email</label>
                  <Input
                    value={brandingDraft.supportEmail || ''}
                    onChange={(e) => setBrandingDraft({ ...brandingDraft, supportEmail: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[var(--text-secondary)]">Website URL</label>
                  <Input
                    value={brandingDraft.websiteUrl || ''}
                    onChange={(e) => setBrandingDraft({ ...brandingDraft, websiteUrl: e.target.value })}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[var(--text-secondary)]">Global Footer Text</label>
                <Input
                  value={brandingDraft.footerText || ''}
                  onChange={(e) => setBrandingDraft({ ...brandingDraft, footerText: e.target.value })}
                />
              </div>

              <Button
                size="sm"
                onClick={async () => {
                  try {
                    const res = await adminApi.saveEmailBranding(brandingDraft);
                    setBrandingDraft(res.branding);
                    toast.success('Global header & footer saved');
                    queryClient.invalidateQueries({ queryKey: ['admin-email-templates'] });
                  } catch (err) {
                    toast.error(getApiErrorMessage(err));
                  }
                }}
              >
                <Save className="h-3.5 w-3.5" />
                Save global branding
              </Button>
            </div>
          ) : draft && activeTemplate ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    { id: 'visual', label: 'Visual Blocks', icon: LayoutTemplate },
                    { id: 'html', label: 'HTML & Text', icon: Code2 },
                    { id: 'preview', label: 'Preview', icon: Eye },
                  ].map((tab) => {
                    const Icon = tab.icon;
                    return (
                      <Button
                        key={tab.id}
                        type="button"
                        size="sm"
                        variant={editorMode === tab.id ? 'default' : 'ghost'}
                        onClick={() => {
                          if (tab.id === 'preview') runPreview();
                          else setEditorMode(tab.id);
                        }}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {tab.label}
                      </Button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    title="Duplicate template"
                    onClick={() => duplicateMutation.mutate(activeTemplate.key)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                  {!activeTemplate.isSystem && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-[var(--danger)]"
                      title="Delete custom template"
                      onClick={() => deleteMutation.mutate(activeTemplate.key)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--text-secondary)]">Subject Line</label>
                  <Input
                    value={draft.subject}
                    onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--text-secondary)]">Preview / Preheader Text</label>
                  <Input
                    value={draft.previewText}
                    onChange={(e) => setDraft({ ...draft, previewText: e.target.value })}
                    placeholder="Short inbox snippet..."
                  />
                </div>
              </div>

              {editorMode === 'visual' && (
                <div className="space-y-3">
                  {/* Block Palette */}
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/50 p-2.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)] mb-1.5">
                      Add Content Block
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {BLOCK_CATALOG.map((blk) => (
                        <button
                          key={blk.type}
                          type="button"
                          onClick={() => {
                            const created = createBlock(blk.type);
                            setDraft({
                              ...draft,
                              blocks: [...(draft.blocks || []), created],
                            });
                            setSelectedBlockId(created.id);
                          }}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] hover:border-[var(--accent-primary)] cursor-pointer"
                        >
                          + {blk.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Block Canvas (Drag & Drop + Reorder) */}
                  <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                    {(draft.blocks || []).length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-6 text-center text-[var(--text-muted)]">
                        No visual blocks yet — click a block above or switch to HTML &amp; Text.
                      </div>
                    ) : (
                      (draft.blocks || []).map((blk, idx) => (
                        <div
                          key={blk.id || idx}
                          draggable
                          onDragStart={() => setDragIndex(idx)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => {
                            if (dragIndex !== null) moveBlock(dragIndex, idx);
                            setDragIndex(null);
                          }}
                          onClick={() => setSelectedBlockId(blk.id)}
                          className={`rounded-xl border p-3 cursor-pointer transition-colors ${
                            selectedBlockId === blk.id
                              ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]/30'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]/40 hover:bg-[var(--bg-surface-subtle)]/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <Badge variant="default" className="text-[10px]">
                                {blk.type}
                              </Badge>
                              <span className="truncate font-medium">
                                {blk.title || blk.text || blk.label || blk.eyebrow || blk.src || 'Configured block'}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() => moveBlock(idx, idx - 1)}
                                className="p-1 rounded hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
                                title="Move up"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveBlock(idx, idx + 1)}
                                className="p-1 rounded hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
                                title="Move down"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const clone = { ...JSON.parse(JSON.stringify(blk)), id: `blk_${Date.now()}` };
                                  const next = [...draft.blocks];
                                  next.splice(idx + 1, 0, clone);
                                  setDraft({ ...draft, blocks: next });
                                  setSelectedBlockId(clone.id);
                                }}
                                className="p-1 rounded hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
                                title="Duplicate block"
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setDraft({
                                    ...draft,
                                    blocks: draft.blocks.filter((b) => b.id !== blk.id),
                                  })
                                }
                                className="p-1 rounded text-[var(--danger)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
                                title="Delete block"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {editorMode === 'html' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-1">
                    {QUICK_VARIABLES.map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => {
                          setDraft({ ...draft, htmlBody: `${draft.htmlBody}\n${v}` });
                        }}
                        className="rounded bg-[var(--bg-surface-subtle)] px-1.5 py-0.5 font-mono text-[10px] hover:bg-[var(--accent-soft)] cursor-pointer"
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[var(--text-secondary)]">
                      HTML Source (Sanitized cleanly on save; scripts &amp; unsafe events stripped)
                    </label>
                    <textarea
                      rows={10}
                      value={draft.htmlBody}
                      onChange={(e) => setDraft({ ...draft, htmlBody: e.target.value })}
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 font-mono text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[var(--text-secondary)]">Plain-Text Fallback</label>
                    <textarea
                      rows={3}
                      value={draft.textBody}
                      onChange={(e) => setDraft({ ...draft, textBody: e.target.value })}
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-2.5 font-mono text-xs"
                    />
                  </div>
                </div>
              )}

              {editorMode === 'preview' && previewResult && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant={previewWidth === 'desktop' ? 'default' : 'ghost'}
                        onClick={() => setPreviewWidth('desktop')}
                      >
                        <Monitor className="h-3.5 w-3.5" />
                        Desktop
                      </Button>
                      <Button
                        size="sm"
                        variant={previewWidth === 'mobile' ? 'default' : 'ghost'}
                        onClick={() => setPreviewWidth('mobile')}
                      >
                        <Smartphone className="h-3.5 w-3.5" />
                        Mobile (375px)
                      </Button>
                      <Button
                        size="sm"
                        variant={previewWidth === 'full' ? 'default' : 'ghost'}
                        onClick={() => setPreviewWidth('full')}
                      >
                        Full Width
                      </Button>
                    </div>
                    <Button size="sm" variant="secondary" onClick={runPreview}>
                      Refresh preview
                    </Button>
                  </div>

                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[11px] space-y-0.5">
                    <div>
                      <strong>From:</strong>{' '}
                      {previewResult.effectiveSender
                        ? `${previewResult.effectiveSender.senderName} <${previewResult.effectiveSender.senderEmail}> (${previewResult.effectiveSender.source})`
                        : 'No sender configured'}
                    </div>
                    <div>
                      <strong>Subject:</strong> {previewResult.subject}
                    </div>
                    {previewResult.previewText && (
                      <div className="text-[var(--text-muted)]">
                        <strong>Preview text:</strong> {previewResult.previewText}
                      </div>
                    )}
                  </div>

                  <div
                    className={`mx-auto rounded-xl border border-[var(--border-subtle)] bg-white text-slate-900 p-2 overflow-auto ${
                      previewWidth === 'mobile'
                        ? 'max-w-[375px]'
                        : previewWidth === 'full'
                          ? 'w-full'
                          : 'max-w-[640px]'
                    }`}
                  >
                    <iframe
                      title="Email visual preview"
                      sandbox=""
                      className="w-full min-h-[380px] border-0"
                      srcDoc={previewResult.html}
                    />
                  </div>
                </div>
              )}
            </>
          ) : null}
        </Card>

        {/* RIGHT INSPECTOR: Block Properties, Style, Sender Override & Versioning */}
        <Card className="lg:col-span-3 p-4 space-y-4">
          {draft && activeTemplate && (
            <>
              {selectedBlock && editorMode === 'visual' && (
                <div className="space-y-2.5 border-b border-[var(--border-subtle)] pb-3">
                  <div className="font-semibold flex items-center justify-between">
                    <span>Block Inspector ({selectedBlock.type})</span>
                  </div>
                  {Object.keys(selectedBlock)
                    .filter((k) => !['id', 'type'].includes(k))
                    .map((propKey) => {
                      const val = selectedBlock[propKey];
                      if (typeof val === 'string' || typeof val === 'number') {
                        const isLong = propKey === 'text' || propKey === 'subtitle' || propKey === 'html';
                        return (
                          <div key={propKey} className="space-y-1">
                            <label className="capitalize text-[10px] text-[var(--text-muted)]">
                              {propKey}
                            </label>
                            {isLong ? (
                              <textarea
                                rows={3}
                                value={String(val)}
                                onChange={(e) =>
                                  updateBlock(selectedBlock.id, { [propKey]: e.target.value })
                                }
                                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2 text-xs"
                              />
                            ) : (
                              <Input
                                value={String(val)}
                                onChange={(e) =>
                                  updateBlock(selectedBlock.id, {
                                    [propKey]:
                                      typeof val === 'number' ? Number(e.target.value) : e.target.value,
                                  })
                                }
                                className="h-8 text-xs"
                              />
                            )}
                          </div>
                        );
                      }
                      if (Array.isArray(val) && typeof val[0] === 'string') {
                        return (
                          <div key={propKey} className="space-y-1">
                            <label className="text-[10px] text-[var(--text-muted)]">
                              List items (one per line)
                            </label>
                            <textarea
                              rows={3}
                              value={val.join('\n')}
                              onChange={(e) =>
                                updateBlock(selectedBlock.id, {
                                  [propKey]: e.target.value.split('\n'),
                                })
                              }
                              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2 text-xs"
                            />
                          </div>
                        );
                      }
                      return null;
                    })}
                </div>
              )}

              <div className="space-y-2.5">
                <div className="font-semibold">Template Settings</div>
                <div className="space-y-1">
                  <label className="text-[10px] text-[var(--text-muted)]">Visual Style Preset</label>
                  <select
                    value={draft.stylePreset}
                    onChange={(e) => setDraft({ ...draft, stylePreset: e.target.value })}
                    className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
                  >
                    <option value="minimal_clean">Minimal Clean</option>
                    <option value="editorial_card">Editorial Digest</option>
                    <option value="executive_bold">Executive Bold</option>
                    <option value="security_alert">Security Notice</option>
                  </select>
                </div>

                <label className="flex items-center justify-between">
                  <span>Use global header</span>
                  <Switch
                    checked={draft.useGlobalHeader}
                    onCheckedChange={(v) => setDraft({ ...draft, useGlobalHeader: v })}
                  />
                </label>
                <label className="flex items-center justify-between">
                  <span>Use global footer</span>
                  <Switch
                    checked={draft.useGlobalFooter}
                    onCheckedChange={(v) => setDraft({ ...draft, useGlobalFooter: v })}
                  />
                </label>

                <div className="rounded-xl border border-[var(--border-subtle)] p-2.5 space-y-2">
                  <label className="flex items-center justify-between font-medium">
                    <span>Sender Override</span>
                    <Switch
                      checked={draft.senderOverrideEnabled}
                      onCheckedChange={(v) => setDraft({ ...draft, senderOverrideEnabled: v })}
                    />
                  </label>
                  {draft.senderOverrideEnabled && (
                    <div className="space-y-1.5">
                      <p className="text-[10px] text-[var(--warning)]">
                        Overrides centralized sender only when enabled. Ensure address is verified with provider.
                      </p>
                      <Input
                        placeholder="Override Sender Name"
                        className="h-7 text-xs"
                        value={draft.senderName}
                        onChange={(e) => setDraft({ ...draft, senderName: e.target.value })}
                      />
                      <Input
                        placeholder="Override Sender Email"
                        className="h-7 text-xs"
                        value={draft.senderEmail}
                        onChange={(e) => setDraft({ ...draft, senderEmail: e.target.value })}
                      />
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-1.5 pt-1">
                  <Button
                    size="sm"
                    onClick={() => saveMutation.mutate({ status: 'published' })}
                    loading={saveMutation.isPending}
                  >
                    <Save className="h-3.5 w-3.5" />
                    Publish Version
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => saveMutation.mutate({ status: 'draft' })}
                    loading={saveMutation.isPending}
                  >
                    Save as Draft
                  </Button>
                  {activeTemplate.isSystem && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await adminApi.restoreEmailTemplate(activeTemplate.key);
                        toast.success('Restored factory template defaults');
                        queryClient.invalidateQueries({ queryKey: ['admin-email-templates'] });
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore Default
                    </Button>
                  )}
                </div>

                {/* Test send from Studio */}
                <div className="border-t border-[var(--border-subtle)] pt-3 space-y-1.5">
                  <label className="text-[10px] text-[var(--text-muted)]">Send Studio Test Email</label>
                  <div className="flex gap-1.5">
                    <Input
                      value={testTo}
                      onChange={(e) => setTestTo(e.target.value)}
                      placeholder="you@example.com"
                      className="h-8 text-xs"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!testTo}
                      onClick={async () => {
                        try {
                          const r = await adminApi.sendTestEmail({
                            to: testTo.trim(),
                            templateKey: activeTemplate.key,
                            category: draft.category,
                            subject: draft.subject,
                            previewText: draft.previewText,
                            stylePreset: draft.stylePreset,
                            blocks: editorMode === 'html' ? [] : draft.blocks,
                            htmlBody: editorMode === 'html' ? draft.htmlBody : undefined,
                          });
                          toast.success(`Test sent from ${r.resolvedSender?.senderEmail || 'configured sender'}`);
                        } catch (err) {
                          toast.error(getApiErrorMessage(err));
                        }
                      }}
                    >
                      <Send className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                {/* Version History */}
                {Array.isArray(activeTemplate.versions) && activeTemplate.versions.length > 0 && (
                  <div className="border-t border-[var(--border-subtle)] pt-3 space-y-1.5">
                    <div className="font-semibold flex items-center gap-1">
                      <History className="h-3.5 w-3.5" />
                      Version History
                    </div>
                    <div className="max-h-28 overflow-y-auto space-y-1">
                      {activeTemplate.versions.map((ver) => (
                        <div
                          key={`${ver.version}-${ver.savedAt}`}
                          className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-surface-subtle)] px-2 py-1 text-[10px]"
                        >
                          <span className="truncate">
                            v{ver.version} · {new Date(ver.savedAt).toLocaleDateString()}
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              await adminApi.restoreEmailTemplateVersion(activeTemplate.key, ver.version);
                              toast.success(`Restored template from v${ver.version}`);
                              queryClient.invalidateQueries({ queryKey: ['admin-email-templates'] });
                            }}
                            className="font-medium text-[var(--accent-primary)] hover:underline cursor-pointer"
                          >
                            Restore
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </Card>
      </div>

      {/* Create Template Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Email Studio Template</DialogTitle>
            <DialogDescription>
              Start a reusable template with visual content blocks and draft versioning.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <Input
              placeholder="Template name (e.g. Q4 Product Digest)"
              value={newTplName}
              onChange={(e) => setNewTplName(e.target.value)}
            />
            <select
              value={newTplCategory}
              onChange={(e) => setNewTplCategory(e.target.value)}
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5"
            >
              <option value="newsletter">Newsletter</option>
              <option value="app_update">Application Update</option>
              <option value="marketing">Marketing Announcement</option>
              <option value="transactional">Transactional</option>
            </select>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!newTplName.trim()}
              loading={createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              Create Template
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
