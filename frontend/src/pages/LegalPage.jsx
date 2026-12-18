import React, { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Calendar,
  Clock,
  FileText,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { legalApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { AppHeader } from '@/components/layout/AppHeader';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/surfaces';

const SLUG_TO_PATH = {
  'privacy-policy': '/privacy-policy',
  terms: '/terms',
  'recording-policy': '/recording-policy',
  'cookie-policy': '/cookie-policy',
  'data-deletion': '/data-deletion',
  'acceptable-use': '/acceptable-use',
  contact: '/legal/contact',
};

function renderFormattedText(text) {
  const blocks = String(text || '')
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  return blocks.map((block, idx) => {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const isBulletList = lines.length > 0 && lines.every((l) => l.startsWith('- '));
    const isOrderedList = lines.length > 0 && lines.every((l) => /^\d+\.\s+/.test(l));

    if (isBulletList) {
      return (
        <ul key={idx} className="list-disc pl-5 space-y-2 text-[var(--text-secondary)]">
          {lines.map((line, i) => {
            const clean = line.slice(2);
            const colonIdx = clean.indexOf(':');
            if (colonIdx > 0 && colonIdx < 48) {
              return (
                <li key={i} className="leading-relaxed">
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {clean.slice(0, colonIdx)}:
                  </strong>
                  {clean.slice(colonIdx + 1)}
                </li>
              );
            }
            return (
              <li key={i} className="leading-relaxed">
                {clean}
              </li>
            );
          })}
        </ul>
      );
    }

    if (isOrderedList) {
      return (
        <ol key={idx} className="list-decimal pl-5 space-y-2 text-[var(--text-secondary)]">
          {lines.map((line, i) => (
            <li key={i} className="leading-relaxed">
              {line.replace(/^\d+\.\s+/, '')}
            </li>
          ))}
        </ol>
      );
    }

    return (
      <p key={idx} className="leading-relaxed text-[var(--text-secondary)] whitespace-pre-line">
        {block}
      </p>
    );
  });
}

export function LegalPage({ slug }) {
  const { user } = useSelector((s) => s.auth);
  const navigate = useNavigate();

  const { data, isLoading, error } = useQuery({
    queryKey: ['legal-document', slug],
    queryFn: () => legalApi.document(slug),
  });

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [slug]);

  const doc = data?.document;
  const settings = data?.settings;
  const navDocs = data?.navigation || [];
  const hasPlaceholders = Boolean(data?.hasUnfilledPlaceholders);
  const missingFields = data?.missingFields || [];

  const currentIdx = navDocs.findIndex((item) => item.slug === slug);
  const prevDoc = currentIdx > 0 ? navDocs[currentIdx - 1] : null;
  const nextDoc = currentIdx >= 0 && currentIdx < navDocs.length - 1 ? navDocs[currentIdx + 1] : null;

  const scrollToSection = (id) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <AppHeader />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:py-10">
        {/* Breadcrumb / Top Nav */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate(user ? '/' : '/login')}
            className="text-[var(--text-secondary)]"
          >
            <ArrowLeft className="h-4 w-4" />
            {user ? 'Back to dashboard' : 'Back to sign in'}
          </Button>
          {user?.role === 'owner' && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/admin?section=legal')}
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Manage in Admin Panel
            </Button>
          )}
        </div>

        {isLoading ? (
          <Card className="p-12 text-center text-sm text-[var(--text-muted)]">
            Loading legal document...
          </Card>
        ) : error || !doc ? (
          <Card className="mx-auto max-w-xl p-8 text-center space-y-3">
            <h1 className="text-xl font-semibold">Document unavailable</h1>
            <p className="text-sm text-[var(--text-secondary)]">
              {getApiErrorMessage(error, 'This legal document is currently unpublished or unavailable.')}
            </p>
            <div className="flex justify-center gap-2 pt-2">
              <Button variant="secondary" onClick={() => navigate('/privacy-policy')}>
                Privacy Policy
              </Button>
              <Button variant="outline" onClick={() => navigate(user ? '/' : '/login')}>
                Return
              </Button>
            </div>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
            {/* Sidebar Navigation & Table of Contents */}
            <aside className="lg:col-span-4 xl:col-span-3 space-y-4 lg:sticky lg:top-20">
              <Card className="p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)] px-2">
                  <FileText className="h-3.5 w-3.5" />
                  Legal Documents
                </div>
                <nav aria-label="Legal sections" className="space-y-0.5">
                  {navDocs.map((item) => {
                    const active = item.slug === slug;
                    return (
                      <Link
                        key={item.slug}
                        to={SLUG_TO_PATH[item.slug] || '/privacy-policy'}
                        className={`block rounded-xl px-3 py-2 text-sm transition-colors ${
                          active
                            ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-primary)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {item.title}
                      </Link>
                    );
                  })}
                </nav>
              </Card>

              {doc.sections?.length > 0 && (
                <Card className="p-4 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)] px-1">
                    <BookOpen className="h-3.5 w-3.5" />
                    Table of Contents
                  </div>
                  <ul className="space-y-1 text-xs">
                    {doc.sections.map((sec) => (
                      <li key={sec.id}>
                        <button
                          type="button"
                          onClick={() => scrollToSection(sec.id)}
                          className="w-full text-left rounded-lg px-2 py-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                        >
                          {sec.heading}
                        </button>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </aside>

            {/* Primary Document Content */}
            <article className="lg:col-span-8 xl:col-span-9 space-y-6">
              {hasPlaceholders && (
                <div className="flex items-start gap-3 rounded-2xl border border-[var(--warning)]/35 bg-[var(--warning-soft)] px-4 py-3.5 text-xs text-[var(--text-primary)]">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--warning)] mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-semibold">Owner Setup Notice: Unconfigured Legal Details</div>
                    <p className="text-[var(--text-secondary)] leading-relaxed">
                      The following operator/legal fields currently display editable placeholders:{' '}
                      {missingFields.map((f) => f.label).join(', ')}. Before public distribution,
                      the owner should update these fields in the{' '}
                      {user?.role === 'owner' ? (
                        <Link to="/admin?section=legal" className="font-semibold text-[var(--accent-primary)] underline">
                          Admin Panel → Legal & Compliance
                        </Link>
                      ) : (
                        'Admin Panel'
                      )}{' '}
                      and obtain jurisdiction-specific legal review.
                    </p>
                  </div>
                </div>
              )}

              <Card className="p-6 sm:p-10 space-y-8">
                {/* Document Header */}
                <header className="space-y-4 border-b border-[var(--border-subtle)] pb-6">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="accent">Version {doc.version}</Badge>
                    <Badge variant="default">
                      <Calendar className="h-3 w-3" />
                      Effective {doc.effectiveDateDisplay}
                    </Badge>
                    <Badge variant="default">
                      <Clock className="h-3 w-3" />
                      Updated {doc.lastUpdatedDateDisplay}
                    </Badge>
                  </div>

                  <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
                    {doc.title}
                  </h1>
                  <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed max-w-3xl">
                    {doc.summary}
                  </p>
                </header>

                {/* Special structured Operator Metadata Grid on /legal/contact */}
                {slug === 'contact' && settings && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-4 text-sm">
                    <div>
                      <div className="text-xs text-[var(--text-muted)]">Application Name</div>
                      <div className="font-medium mt-0.5">{settings.applicationName}</div>
                    </div>
                    <div>
                      <div className="text-xs text-[var(--text-muted)]">Owner / Legal Entity</div>
                      <div className="font-medium mt-0.5">{settings.legalEntityName}</div>
                    </div>
                    <div>
                      <div className="text-xs text-[var(--text-muted)]">Country of Operation</div>
                      <div className="font-medium mt-0.5">{settings.countryOfOperation}</div>
                    </div>
                    <div>
                      <div className="text-xs text-[var(--text-muted)]">Governing Law</div>
                      <div className="font-medium mt-0.5">{settings.governingLaw}</div>
                    </div>
                    <div>
                      <div className="text-xs text-[var(--text-muted)]">General Contact Email</div>
                      <div className="font-mono text-xs mt-0.5 flex items-center gap-1.5">
                        <Mail className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                        {settings.contactEmail}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-[var(--text-muted)]">Privacy Contact Email</div>
                      <div className="font-mono text-xs mt-0.5 flex items-center gap-1.5">
                        <Mail className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                        {settings.privacyEmail}
                      </div>
                    </div>
                    <div className="sm:col-span-2">
                      <div className="text-xs text-[var(--text-muted)]">Support & Abuse Email</div>
                      <div className="font-mono text-xs mt-0.5 flex items-center gap-1.5">
                        <Mail className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                        {settings.supportEmail}
                      </div>
                    </div>
                  </div>
                )}

                {/* Quick Action Box on /data-deletion */}
                {slug === 'data-deletion' && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/70 p-4 text-sm">
                    <div className="space-y-0.5">
                      <div className="font-semibold">Self-Service Account & Data Removal</div>
                      <div className="text-xs text-[var(--text-secondary)]">
                        {user
                          ? 'Open Settings to disconnect Google Drive, review policy acceptances, or permanently delete your account.'
                          : 'Sign in to access account deletion and Google Drive disconnection tools inside Settings.'}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      onClick={() =>
                        navigate(user ? '/settings?tab=legal' : '/login?redirect=/settings?tab=legal')
                      }
                    >
                      {user ? 'Open Settings' : 'Sign in to manage data'}
                    </Button>
                  </div>
                )}

                {/* Document Sections */}
                <div className="space-y-8 max-w-3xl text-sm sm:text-[15px]">
                  {doc.sections.map((section) => (
                    <section
                      key={section.id}
                      id={section.id}
                      className="scroll-mt-24 space-y-3"
                    >
                      <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                        {section.heading}
                      </h2>
                      <div className="space-y-3">{renderFormattedText(section.body)}</div>
                    </section>
                  ))}
                </div>

                {/* Footer Controls inside Document */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-6">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                    Back to top
                  </Button>

                  <div className="flex flex-wrap items-center gap-2">
                    {prevDoc && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => navigate(SLUG_TO_PATH[prevDoc.slug])}
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        {prevDoc.title}
                      </Button>
                    )}
                    {nextDoc && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => navigate(SLUG_TO_PATH[nextDoc.slug])}
                      >
                        {nextDoc.title}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            </article>
          </div>
        )}
      </main>

      <LegalFooter />
    </div>
  );
}
