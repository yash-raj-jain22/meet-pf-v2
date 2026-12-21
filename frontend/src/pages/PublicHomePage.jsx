import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Captions,
  Check,
  CheckCircle2,
  Cloud,
  Disc,
  Hand,
  Keyboard,
  Lock,
  Mail,
  Mic,
  Monitor,
  MonitorUp,
  Moon,
  PhoneOff,
  Shield,
  Sparkles,
  Sun,
  Users,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { newsletterApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { setThemePreference } from '@/store/themeSlice';
import { MeridianLogo } from '@/components/brand/MeridianLogo';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge, Card, ExpandableSection } from '@/components/ui/surfaces';
import { extractMeetingCodeFromInput } from '@/lib/utils';

const HIGHLIGHTS = [
  {
    icon: Video,
    title: 'Adaptive studio video',
    description:
      'LiveKit-powered adaptive streaming respects every participant camera aspect ratio without cropping portrait or desktop feeds.',
  },
  {
    icon: MonitorUp,
    title: 'Screen sharing & annotation',
    description:
      'Share an entire screen, window, or browser tab with host approval modes, system audio options, and floating preview PiP.',
  },
  {
    icon: Disc,
    title: 'Personal cloud recordings',
    description:
      'Save recordings straight to your connected Google Drive, Microsoft OneDrive, or Dropbox rather than a shared platform drive.',
  },
  {
    icon: Shield,
    title: 'Private host controls',
    description:
      'Waiting rooms, meeting passcodes, attendee permissions, co-host delegation, and transparent support observer approvals.',
  },
  {
    icon: Sparkles,
    title: 'AI meeting assistance',
    description:
      'Configurable Groq and Google Gemini summarization, live speech captions, and transcript Q&A only when you opt in.',
  },
  {
    icon: Monitor,
    title: 'Desktop & mobile ready',
    description:
      'Clean pre-join hardware diagnostics, light and dark studio themes, push-to-talk, and fast multi-tab recovery everywhere.',
  },
];

const STEPS = [
  {
    step: '01',
    title: 'Create or schedule a room',
    description:
      'Launch an instant meeting in one click or schedule a recurring call with calendar (.ics) invites and timed reminders.',
  },
  {
    step: '02',
    title: 'Invite via private link or code',
    description:
      'Control access with open links, authenticated-only doors, waiting rooms, or host passcodes before anyone enters.',
  },
  {
    step: '03',
    title: 'Collaborate & own your recordings',
    description:
      'Run focused meetings with chat, polls, Q&A, whiteboard, and optionally export recordings to your personal cloud storage.',
  },
];

const FAQS = [
  {
    q: 'How do participants join a Meridian meeting?',
    a: 'Anyone with a valid meeting link or code can open the pre-join screen to verify their camera and microphone first. Depending on the host’s policy, meetings may allow guests by name, require an account, or use a waiting room and passcode.',
  },
  {
    q: 'Can guests join without creating an account?',
    a: 'Yes, when the host chooses the "Open" access policy. Hosts can switch any room to "Signed-in users only" or "Invite only" at any time.',
  },
  {
    q: 'How do recordings and visible consent indicators work?',
    a: 'Only authorized hosts or permitted co-hosts can start recording, and must confirm a storage destination first. Every participant sees a persistent recording indicator bar while recording is active.',
  },
  {
    q: 'Who owns and accesses recordings saved to cloud storage?',
    a: 'You choose your own connected Google Drive, OneDrive, or Dropbox folder for recordings you initiate. Platform administrators never gain automatic browsing access to your personal cloud drive.',
  },
  {
    q: 'How is my account data and privacy handled?',
    a: 'Account registration does not auto-subscribe you to newsletters, external AI providers receive transcripts only when enabled, and you can delete your account, notifications, history, or disconnect cloud storage directly in Settings.',
  },
];

export function PublicHomePage() {
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const { effective: effectiveTheme } = useSelector((s) => s.theme);

  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [subEmail, setSubEmail] = useState('');
  const [subName, setSubName] = useState('');
  const [subConsent, setSubConsent] = useState(false);
  const [subLoading, setSubLoading] = useState(false);
  const [subResult, setSubResult] = useState(null);

  const handleJoinSubmit = (e) => {
    e.preventDefault();
    const code = extractMeetingCodeFromInput(joinCodeInput);
    if (!code) {
      toast.error('Enter a meeting code or invitation link to join');
      return;
    }
    navigate(`/join/${code}`);
  };

  const handleSubscribe = async (e) => {
    e.preventDefault();
    if (!subConsent) {
      toast.error('Please check the consent box to receive optional newsletter emails.');
      return;
    }
    setSubLoading(true);
    try {
      const res = await newsletterApi.subscribe({
        email: subEmail.trim(),
        name: subName.trim(),
        consent: true,
      });
      setSubResult(res);
      toast.success(res.message || 'Check your inbox to confirm your subscription');
      if (!res.alreadySubscribed) {
        setSubEmail('');
        setSubName('');
        setSubConsent(false);
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Unable to subscribe right now'));
    } finally {
      setSubLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Public Header */}
      <header className="sticky top-0 z-30 h-16 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/92 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-7">
            <Link to="/" className="focus-visible:outline-none">
              <MeridianLogo />
            </Link>
            <nav aria-label="Homepage sections" className="hidden md:flex items-center gap-6 text-sm text-[var(--text-secondary)]">
              <a href="#features" className="hover:text-[var(--text-primary)] transition-colors">
                Features
              </a>
              <a href="#how-it-works" className="hover:text-[var(--text-primary)] transition-colors">
                How it works
              </a>
              <a href="#security" className="hover:text-[var(--text-primary)] transition-colors">
                Security &amp; privacy
              </a>
              <a href="#faq" className="hover:text-[var(--text-primary)] transition-colors">
                FAQ
              </a>
            </nav>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Toggle color theme"
              onClick={() => dispatch(setThemePreference(effectiveTheme === 'dark' ? 'light' : 'dark'))}
            >
              {effectiveTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
            <a
              href="#join-room-input"
              className="hidden sm:inline-flex items-center px-3 py-1.5 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Join a meeting
            </a>
            <Link to="/login">
              <Button variant="ghost" size="sm">
                Sign in
              </Button>
            </Link>
            <Link to="/register">
              <Button variant="pill" size="sm">
                Start a meeting
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero */}
        <section className="mx-auto max-w-7xl px-4 pt-12 pb-16 sm:px-6 lg:pt-20 lg:pb-24">
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-center">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24 }}
              className="lg:col-span-6 space-y-6"
            >
              <Badge variant="accent" className="px-3 py-1">
                Private video conferencing · Built around user ownership
              </Badge>

              <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight text-[var(--text-primary)] leading-[1.12]">
                Private video meetings, calm by design.
              </h1>

              <p className="text-base sm:text-lg text-[var(--text-secondary)] leading-relaxed max-w-xl">
                Simple outside the call, complete inside. Host instant or scheduled meetings with
                clear device diagnostics, transparent recording consent, and personal Google Drive,
                OneDrive, or Dropbox storage.
              </p>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
                <Link to="/register">
                  <Button variant="pill" size="lg" className="h-12 px-6 text-[15px] w-full sm:w-auto">
                    <Video className="h-4 w-4" />
                    Get started
                  </Button>
                </Link>
                <Link to="/login">
                  <Button variant="secondary" size="lg" className="h-12 px-5 rounded-full text-[15px] w-full sm:w-auto">
                    Sign in to host
                  </Button>
                </Link>
              </div>

              <form
                id="join-room-input"
                onSubmit={handleJoinSubmit}
                className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 max-w-md pt-2"
              >
                <div className="relative flex-1">
                  <Keyboard className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                  <Input
                    value={joinCodeInput}
                    onChange={(e) => setJoinCodeInput(e.target.value)}
                    placeholder="Enter a meeting code or link"
                    aria-label="Enter a meeting code or link"
                    className="h-11 pl-10 rounded-full bg-[var(--bg-surface)]"
                  />
                </div>
                <Button type="submit" variant="outline" className="h-11 rounded-full px-5 shrink-0">
                  Join a meeting
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </form>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--text-muted)] pt-1">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                  Google Meet-inspired clean workflow
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                  Your recordings stay in your own Drive
                </span>
              </div>
            </motion.div>

            {/* Authentic Product UI Preview (faithful structural mirror of Meridian Room UI) */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, delay: 0.06 }}
              className="lg:col-span-6"
            >
              <div className="overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-stage)] shadow-[var(--shadow-lg)]">
                {/* Meeting Header Strip */}
                <div className="flex items-center justify-between border-b border-white/10 bg-black/45 px-4 py-2.5 text-xs text-white">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                    <span className="font-medium">Weekly Architecture Sync</span>
                    <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-white/75">
                      kxp-4920-mrv
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-white/75">
                    <span className="inline-flex items-center gap-1 rounded-full bg-red-500/20 px-2 py-0.5 text-red-200">
                      <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
                      REC · Drive
                    </span>
                    <Lock className="h-3.5 w-3.5 text-emerald-400" />
                  </div>
                </div>

                {/* Video Stage Preview */}
                <div className="relative p-3 sm:p-4 space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="relative aspect-video rounded-xl border-2 border-[var(--accent-primary)] bg-[var(--bg-tile)] p-3 flex flex-col justify-between">
                      <div className="flex items-center justify-between">
                        <span className="rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white">
                          Active speaker
                        </span>
                        <Shield className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                      </div>
                      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-blue-600 text-xs font-semibold text-white">
                        AR
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-[var(--text-primary)]">
                        <span className="font-medium">Aarav Rao · Host</span>
                        <Mic className="h-3 w-3 text-emerald-500" />
                      </div>
                    </div>

                    <div className="relative aspect-video rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-tile)] p-3 flex flex-col justify-between">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/90 px-2 py-0.5 text-[10px] font-medium text-white">
                          <Hand className="h-2.5 w-2.5" />
                          Hand raised
                        </span>
                      </div>
                      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-indigo-600 text-xs font-semibold text-white">
                        MK
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-[var(--text-primary)]">
                        <span className="font-medium">Maya Kapoor</span>
                        <span className="text-[10px] text-[var(--text-muted)]">HD</span>
                      </div>
                    </div>
                  </div>

                  {/* Floating Self PiP indicator */}
                  <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-2">
                      <Captions className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                      <span>&ldquo;Let&rsquo;s confirm retention is set to 30 days on Drive.&rdquo;</span>
                    </span>
                    <span className="rounded bg-[var(--bg-surface-subtle)] px-1.5 py-0.5 text-[10px] font-mono">
                      PiP Active
                    </span>
                  </div>
                </div>

                {/* Live Toolbar Strip */}
                <div className="flex items-center justify-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-3">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                    <Mic className="h-3.5 w-3.5" />
                  </span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                    <Video className="h-3.5 w-3.5" />
                  </span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                    <MonitorUp className="h-3.5 w-3.5" />
                  </span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                    <Users className="h-3.5 w-3.5" />
                  </span>
                  <span className="ml-1 flex h-8 items-center gap-1 rounded-full bg-[var(--danger)] px-3 text-[11px] font-medium text-white">
                    <PhoneOff className="h-3 w-3" />
                    Leave
                  </span>
                </div>
              </div>
            </motion.div>
          </div>
        </section>

        {/* Highlights */}
        <section id="features" className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 py-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 space-y-10">
            <div className="max-w-2xl space-y-2">
              <h2 className="text-2xl sm:text-3xl font-semibold">Built for calm, reliable meetings</h2>
              <p className="text-sm sm:text-base text-[var(--text-secondary)]">
                Every workflow avoids clutter while surfacing real controls for audio, video quality,
                participants, and storage inside your call.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {HIGHLIGHTS.map((item) => {
                const Icon = item.icon;
                return (
                  <Card key={item.title} className="p-6 space-y-3 hover:border-[var(--border-strong)] transition-colors">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                      <Icon className="h-5 w-5" />
                    </div>
                    <h3 className="text-base font-semibold">{item.title}</h3>
                    <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                      {item.description}
                    </p>
                  </Card>
                );
              })}
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="py-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 space-y-10">
            <div className="max-w-xl space-y-2">
              <h2 className="text-2xl sm:text-3xl font-semibold">How it works</h2>
              <p className="text-sm sm:text-base text-[var(--text-secondary)]">
                Start meetings quickly with verified pre-join hardware checks and predictable room security.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {STEPS.map((s) => (
                <Card key={s.step} className="p-6 space-y-2.5">
                  <div className="font-mono text-xs font-semibold text-[var(--accent-primary)]">
                    STEP {s.step}
                  </div>
                  <h3 className="text-base font-semibold">{s.title}</h3>
                  <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                    {s.description}
                  </p>
                </Card>
              ))}
            </div>
          </div>
        </section>

        {/* Security & Privacy */}
        <section id="security" className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 py-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-6 space-y-4">
              <h2 className="text-2xl sm:text-3xl font-semibold">Privacy &amp; security by architecture</h2>
              <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed">
                Meridian separates transactional communication from optional newsletters, isolates each
                user’s cloud storage OAuth tokens with AES-256-GCM encryption at rest, and logs every
                administrative support request transparently.
              </p>
              <div className="flex flex-wrap gap-3 pt-1">
                <Link to="/privacy-policy">
                  <Button variant="secondary" size="sm">Read Privacy Policy</Button>
                </Link>
                <Link to="/recording-policy">
                  <Button variant="ghost" size="sm">Recording &amp; Consent Policy</Button>
                </Link>
              </div>
            </div>
            <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                {
                  icon: Shield,
                  title: 'Access-controlled rooms',
                  text: 'Enforce passcodes, waiting rooms, room locks, or signed-in member gates per meeting.',
                },
                {
                  icon: Cloud,
                  title: 'Personal Drive isolation',
                  text: 'Each user authorizes their own Drive, OneDrive, or Dropbox folder independently.',
                },
                {
                  icon: Lock,
                  title: 'Transparent support mode',
                  text: 'Troubleshooting observer access requires explicit consent, visible indicators, and full audit logs.',
                },
                {
                  icon: CheckCircle2,
                  title: 'Verified email & data rights',
                  text: 'Manage policy acceptances, revoke sessions, or delete account records directly in Settings.',
                },
              ].map((card) => {
                const Icon = card.icon;
                return (
                  <Card key={card.title} className="p-4 space-y-2">
                    <Icon className="h-4 w-4 text-[var(--accent-primary)]" />
                    <div className="text-sm font-semibold">{card.title}</div>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{card.text}</p>
                  </Card>
                );
              })}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="py-16">
          <div className="mx-auto max-w-4xl px-4 sm:px-6 space-y-6">
            <div className="space-y-1.5 text-center">
              <h2 className="text-2xl sm:text-3xl font-semibold">Frequently asked questions</h2>
              <p className="text-sm text-[var(--text-secondary)]">
                Clear answers about joining calls, recordings, storage ownership, and privacy.
              </p>
            </div>
            <div className="space-y-3">
              {FAQS.map((item, idx) => (
                <ExpandableSection key={item.q} title={item.q} defaultOpen={idx === 0}>
                  <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{item.a}</p>
                </ExpandableSection>
              ))}
            </div>
          </div>
        </section>

        {/* Public Newsletter Signup */}
        <section className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] py-14">
          <div className="mx-auto max-w-4xl px-4 sm:px-6">
            <Card className="p-6 sm:p-8 space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                  <Mail className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold">Product release notes &amp; updates</h2>
                  <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
                    Optional release announcements verified by double opt-in. Never required to use
                    Meridian or join a meeting.
                  </p>
                </div>
              </div>

              {subResult ? (
                <div className="rounded-xl border border-[var(--success)]/30 bg-[var(--success-soft)] p-4 text-sm space-y-1">
                  <div className="font-semibold text-[var(--success)]">
                    {subResult.alreadySubscribed ? 'Already subscribed' : 'Confirmation pending'}
                  </div>
                  <p className="text-xs text-[var(--text-primary)]">{subResult.message}</p>
                  {subResult.manageToken && (
                    <Link
                      to={`/newsletter/preferences?token=${encodeURIComponent(subResult.manageToken)}`}
                      className="inline-block pt-1 text-xs font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      Manage email preferences
                    </Link>
                  )}
                </div>
              ) : (
                <form onSubmit={handleSubscribe} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-5">
                      <Input
                        type="email"
                        required
                        value={subEmail}
                        onChange={(e) => setSubEmail(e.target.value)}
                        placeholder="you@example.com"
                        aria-label="Newsletter email address"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <Input
                        type="text"
                        value={subName}
                        onChange={(e) => setSubName(e.target.value)}
                        placeholder="Name (optional)"
                        aria-label="Subscriber name (optional)"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <Button type="submit" loading={subLoading} className="w-full">
                        Subscribe
                      </Button>
                    </div>
                  </div>
                  <label className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={subConsent}
                      onChange={(e) => setSubConsent(e.target.checked)}
                      className="mt-0.5 rounded border-[var(--border-strong)]"
                    />
                    <span>
                      I explicitly opt in to receive optional product updates and release newsletters.
                      I can verify, adjust categories, or unsubscribe at any time. See{' '}
                      <Link to="/privacy-policy" className="text-[var(--accent-primary)] hover:underline">
                        Privacy Policy
                      </Link>
                      .
                    </span>
                  </label>
                </form>
              )}
            </Card>
          </div>
        </section>
      </main>

      <LegalFooter />
    </div>
  );
}
