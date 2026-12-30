import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Bell,
  Disc,
  HardDrive,
  KeyRound,
  MailCheck,
  Monitor,
  Palette,
  Scale,
  Sliders,
  Trash2,
  UserCircle,
  Volume2,
} from 'lucide-react';
import { toast } from 'sonner';
import { authApi, integrationsApi, newsletterApi, usersApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { setUser } from '@/store/authSlice';
import { setReducedMotion, setThemePreference } from '@/store/themeSlice';
import { updateMediaPrefs } from '@/store/mediaPrefsSlice';
import { getInitials } from '@/lib/utils';
import {
  COMMON_TIMEZONES,
  formatReminderTimingLabel,
  getDetectedTimeZone,
} from '@/lib/timezone';
import {
  VIDEO_QUALITY_PRESETS,
  enumerateMediaDevices,
  playSpeakerTestTone,
} from '@/services/mediaEngine';
import { AppHeader } from '@/components/layout/AppHeader';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { CAPTION_LANGUAGES } from '@/components/meeting/LiveCaptionsBar';
import { DiagnosticsPanel } from '@/components/meeting/DiagnosticsPanel';
import { GoogleDriveCard } from '@/components/settings/GoogleDriveCard';
import { CloudStorageCards } from '@/components/settings/CloudStorageCards';
import { AvatarUploaderCard } from '@/components/settings/AvatarUploaderCard';
import { EmailOtpCard } from '@/components/auth/EmailOtpCard';
import { LegalPrivacySection } from '@/components/settings/LegalPrivacySection';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge, Card, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/surfaces';

const AVATAR_SWATCHES = ['#2563EB', '#4F46E5', '#0D9488', '#D97706', '#DC2626', '#7C3AED'];

function normalizeSettingsTab(rawTab) {
  if (!rawTab) return 'account';
  if (rawTab === 'audio' || rawTab === 'video' || rawTab === 'diagnostics') return 'audio_video';
  if (rawTab === 'security') return 'account';
  if (rawTab === 'privacy' || rawTab === 'legal') return 'legal';
  if (rawTab === 'storage' || rawTab === 'recording') return 'recording';
  if (['account', 'audio_video', 'meeting', 'recording', 'notifications', 'appearance', 'legal'].includes(rawTab)) {
    return rawTab;
  }
  return 'account';
}

export function SettingsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const dispatch = useDispatch();
  const queryClient = useQueryClient();
  const { user } = useSelector((s) => s.auth);
  const theme = useSelector((s) => s.theme);
  const prefs = useSelector((s) => s.mediaPrefs);

  const [activeTab, setActiveTab] = useState(() => normalizeSettingsTab(searchParams.get('tab')));

  useEffect(() => {
    const raw = searchParams.get('tab');
    if (raw) {
      setActiveTab(normalizeSettingsTab(raw));
    }
    const driveState = searchParams.get('drive');
    if (driveState === 'connected') {
      toast.success('Google Drive connected successfully');
      queryClient.invalidateQueries({ queryKey: ['google-drive-status'] });
      queryClient.invalidateQueries({ queryKey: ['google-drive-folders'] });
    } else if (driveState === 'error') {
      toast.error(searchParams.get('reason') || 'Google Drive connection failed');
    }
  }, [searchParams, queryClient]);

  const [name, setName] = useState(user?.name || '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl || '');
  const [avatarColor, setAvatarColor] = useState(user?.avatarColor || '#2563EB');
  const [devices, setDevices] = useState({ microphones: [], cameras: [], speakers: [] });
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Email OTP verification & change email state
  const [verifyOtpChallenge, setVerifyOtpChallenge] = useState(null);
  const [changeEmailInput, setChangeEmailInput] = useState('');
  const [changeEmailChallenge, setChangeEmailChallenge] = useState(null);
  const [sendingEmailOtp, setSendingEmailOtp] = useState(false);

  // 2FA state
  const [twoFaSetup, setTwoFaSetup] = useState(null);
  const [twoFaCode, setTwoFaCode] = useState('');
  const [backupCodes, setBackupCodes] = useState([]);
  const [disablePw, setDisablePw] = useState('');
  const [disableCode, setDisableCode] = useState('');

  useEffect(() => {
    if (user?.name !== undefined) setName(user.name || '');
    if (user?.avatarUrl !== undefined) setAvatarUrl(user.avatarUrl || '');
    if (user?.avatarColor) setAvatarColor(user.avatarColor);
  }, [user?.name, user?.avatarUrl, user?.avatarColor]);

  useEffect(() => {
    enumerateMediaDevices().then(setDevices).catch(() => {});
  }, []);

  const { data: sessionsData } = useQuery({
    queryKey: ['auth-sessions'],
    queryFn: authApi.sessions,
  });

  const { data: driveStatus } = useQuery({
    queryKey: ['google-drive-status'],
    queryFn: integrationsApi.googleDriveStatus,
  });

  const { data: myNewsletterStatus } = useQuery({
    queryKey: ['my-newsletter-status'],
    queryFn: newsletterApi.myStatus,
  });

  const { data: reminderPolicyData } = useQuery({
    queryKey: ['reminder-policy'],
    queryFn: usersApi.reminderPolicy,
  });

  const reminderPolicy = reminderPolicyData?.policy || {
    enabled: true,
    channels: { email: true, inApp: true, browser: true },
    availableTimings: [5, 10, 15, 30, 60, 120, 1440],
    defaultTimings: [15],
  };

  const browserSupported = typeof Notification !== 'undefined';
  const [browserPerm, setBrowserPerm] = useState(
    browserSupported ? Notification.permission : 'unsupported'
  );

  const savePreferences = async (section, data) => {
    try {
      const res = await usersApi.updatePreferences({ [section]: data });
      dispatch(setUser(res.user));
      toast.success('Preferences saved');
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    try {
      const res = await usersApi.updateProfile({
        name: name.trim(),
        avatarUrl: avatarUrl.trim(),
        avatarColor,
      });
      dispatch(setUser(res.user));
      toast.success('Profile updated');
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    try {
      await authApi.changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      toast.success('Password updated and other sessions revoked');
      queryClient.invalidateQueries({ queryKey: ['auth-sessions'] });
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const userPrefs = user?.preferences || {};
  const notifPrefs = {
    emailEnabled: userPrefs.notifications?.emailEnabled !== false,
    inAppEnabled: userPrefs.notifications?.inAppEnabled !== false,
    meetingRemindersEnabled: userPrefs.notifications?.meetingRemindersEnabled !== false,
    browserNotifications: Boolean(
      userPrefs.notifications?.browserNotifications || userPrefs.notifications?.desktopNotifications
    ),
    reminderTimings:
      Array.isArray(userPrefs.notifications?.reminderTimings) &&
      userPrefs.notifications.reminderTimings.length > 0
        ? userPrefs.notifications.reminderTimings
        : reminderPolicy.defaultTimings,
    timezone: userPrefs.notifications?.timezone || getDetectedTimeZone(),
  };

  const handleToggleBrowserNotifications = async (nextVal) => {
    if (!nextVal) {
      await savePreferences('notifications', {
        browserNotifications: false,
        desktopNotifications: false,
      });
      return;
    }
    if (!browserSupported) {
      toast.error('This browser does not support desktop Notifications.');
      return;
    }
    if (Notification.permission === 'denied') {
      setBrowserPerm('denied');
      toast.error('Browser notifications are blocked in your browser site settings.');
      return;
    }
    let perm = Notification.permission;
    if (perm === 'default') {
      perm = await Notification.requestPermission().catch(() => 'denied');
      setBrowserPerm(perm);
    }
    if (perm !== 'granted') {
      toast.info('Browser notification permission was not granted.');
      return;
    }
    await savePreferences('notifications', {
      browserNotifications: true,
      desktopNotifications: true,
    });
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)]">
      <AppHeader />

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 space-y-6">
        <div>
          <h1 className="text-2xl font-semibold">Personal Settings</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Manage your account, audio and video devices, meeting defaults, recording destination,
            notifications, and appearance.
          </p>
        </div>

        <Tabs
          value={activeTab}
          onValueChange={(nextTab) => {
            setActiveTab(nextTab);
            setSearchParams({ tab: nextTab }, { replace: true });
          }}
        >
          <TabsList className="flex flex-wrap h-auto gap-1">
            <TabsTrigger value="account">
              <UserCircle className="h-3.5 w-3.5" />
              Account
            </TabsTrigger>
            <TabsTrigger value="audio_video">
              <Volume2 className="h-3.5 w-3.5" />
              Audio & Video
            </TabsTrigger>
            <TabsTrigger value="meeting">
              <Sliders className="h-3.5 w-3.5" />
              Meeting
            </TabsTrigger>
            <TabsTrigger value="recording">
              <Disc className="h-3.5 w-3.5" />
              Storage & Recordings
            </TabsTrigger>
            <TabsTrigger value="notifications">
              <Bell className="h-3.5 w-3.5" />
              Notifications
            </TabsTrigger>
            <TabsTrigger value="appearance">
              <Palette className="h-3.5 w-3.5" />
              Appearance
            </TabsTrigger>
            <TabsTrigger value="legal">
              <Scale className="h-3.5 w-3.5" />
              Legal &amp; Privacy
            </TabsTrigger>
          </TabsList>

          {/* 1. ACCOUNT */}
          <TabsContent value="account" className="space-y-4">
            <Card className="p-6 space-y-5">
              <AvatarUploaderCard
                user={user}
                onUserUpdated={(updatedUser) => {
                  dispatch(setUser(updatedUser));
                  setAvatarUrl(updatedUser?.avatarUrl || '');
                }}
              />

              <form onSubmit={handleSaveProfile} className="space-y-4 border-t border-[var(--border-subtle)] pt-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--text-secondary)]">Display name</label>
                    <Input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Display name"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--text-secondary)]">
                      Fallback avatar URL (optional)
                    </label>
                    <Input
                      type="url"
                      value={avatarUrl}
                      onChange={(e) => setAvatarUrl(e.target.value)}
                      placeholder="https://example.com/photo.jpg"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-[var(--text-secondary)]">Avatar accent:</span>
                    {AVATAR_SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        aria-label={`Color ${swatch}`}
                        onClick={() => setAvatarColor(swatch)}
                        className={`h-5 w-5 rounded-full cursor-pointer transition-transform ${
                          avatarColor === swatch ? 'ring-2 ring-offset-2 ring-[var(--accent-primary)] scale-110' : ''
                        }`}
                        style={{ backgroundColor: swatch }}
                      />
                    ))}
                  </div>
                  <Button type="submit">Save profile</Button>
                </div>
              </form>
            </Card>

            {/* Connected Accounts Summary */}
            <Card className="p-6 space-y-3">
              <h2 className="text-base font-semibold">Connected accounts</h2>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] p-3.5 text-sm">
                <div className="flex items-center gap-3">
                  <HardDrive className="h-4 w-4 text-[var(--accent-primary)]" />
                  <div>
                    <div className="font-medium flex items-center gap-2">
                      Google Drive
                      <Badge variant={driveStatus?.connected ? 'success' : 'default'}>
                        {driveStatus?.connected ? 'Connected' : 'Not connected'}
                      </Badge>
                    </div>
                    <div className="text-xs text-[var(--text-muted)]">
                      {driveStatus?.connected
                        ? `Connected as ${driveStatus.email} (folder: ${driveStatus.selectedFolderName || 'My Drive'})`
                        : 'Connect Google Drive to save recordings directly into your personal Drive.'}
                    </div>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setActiveTab('recording');
                    setSearchParams({ tab: 'recording' }, { replace: true });
                  }}
                >
                  Manage in Recording
                </Button>
              </div>
              {user?.authProviders?.google?.sub && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] p-3.5 text-sm">
                  <div>
                    <div className="font-medium flex items-center gap-2">
                      Google Sign-In
                      <Badge variant="success">Linked</Badge>
                    </div>
                    <div className="text-xs text-[var(--text-muted)]">
                      {user.authProviders.google.email || user.email}
                    </div>
                  </div>
                </div>
              )}
            </Card>

            {/* Email Verification & Change Email via OTP */}
            <Card className="p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold flex items-center gap-2">
                    <MailCheck className="h-4 w-4 text-[var(--accent-primary)]" />
                    Email address &amp; OTP verification
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Current email: <strong className="text-[var(--text-primary)]">{user?.email}</strong>
                  </p>
                </div>
                <Badge variant={user?.emailVerified ? 'success' : 'warning'}>
                  {user?.emailVerified ? 'Verified' : 'Unverified'}
                </Badge>
              </div>

              {!user?.emailVerified && !verifyOtpChallenge && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={sendingEmailOtp}
                  onClick={async () => {
                    setSendingEmailOtp(true);
                    try {
                      const res = await authApi.requestOtp({
                        email: user.email,
                        purpose: 'register_verify',
                      });
                      setVerifyOtpChallenge(res);
                      toast.success(`Verification code sent to ${user.email}`);
                    } catch (err) {
                      toast.error(getApiErrorMessage(err));
                    } finally {
                      setSendingEmailOtp(false);
                    }
                  }}
                >
                  Send verification OTP
                </Button>
              )}

              {verifyOtpChallenge && (
                <div className="rounded-xl border border-[var(--border-subtle)] p-4">
                  <EmailOtpCard
                    email={user?.email}
                    purpose="register_verify"
                    title="Verify account email"
                    initialExpiresAt={verifyOtpChallenge.expiresAt}
                    initialResendAt={verifyOtpChallenge.resendAvailableAt}
                    onVerified={async () => {
                      toast.success('Email address verified');
                      setVerifyOtpChallenge(null);
                      const me = await authApi.me().catch(() => null);
                      if (me?.user) dispatch(setUser(me.user));
                    }}
                    onCancel={() => setVerifyOtpChallenge(null)}
                  />
                </div>
              )}

              <div className="border-t border-[var(--border-subtle)] pt-4 space-y-3">
                <div className="text-xs font-medium text-[var(--text-secondary)]">
                  Change email address (verified via 6-digit OTP sent to new address)
                </div>
                {!changeEmailChallenge ? (
                  <form
                    className="flex flex-wrap gap-2"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const next = changeEmailInput.trim().toLowerCase();
                      if (!next) return;
                      setSendingEmailOtp(true);
                      try {
                        const res = await authApi.requestOtp({
                          purpose: 'email_change',
                          newEmail: next,
                        });
                        setChangeEmailChallenge({ email: next, ...res });
                        toast.success(`Verification OTP sent to ${next}`);
                      } catch (err) {
                        toast.error(getApiErrorMessage(err));
                      } finally {
                        setSendingEmailOtp(false);
                      }
                    }}
                  >
                    <Input
                      type="email"
                      required
                      value={changeEmailInput}
                      onChange={(e) => setChangeEmailInput(e.target.value)}
                      placeholder="new-email@example.com"
                      className="max-w-xs"
                    />
                    <Button type="submit" size="sm" variant="secondary" loading={sendingEmailOtp}>
                      Send OTP to new email
                    </Button>
                  </form>
                ) : (
                  <div className="rounded-xl border border-[var(--border-subtle)] p-4">
                    <EmailOtpCard
                      email={changeEmailChallenge.email}
                      purpose="email_change"
                      title="Confirm new email address"
                      initialExpiresAt={changeEmailChallenge.expiresAt}
                      initialResendAt={changeEmailChallenge.resendAvailableAt}
                      onSubmitCode={async (code) => {
                        const res = await authApi.verifyOtp({
                          email: changeEmailChallenge.email,
                          newEmail: changeEmailChallenge.email,
                          purpose: 'email_change',
                          code,
                        });
                        if (res.user) dispatch(setUser(res.user));
                        setChangeEmailChallenge(null);
                        setChangeEmailInput('');
                        toast.success('Account email address updated');
                      }}
                      onCancel={() => setChangeEmailChallenge(null)}
                    />
                  </div>
                )}
              </div>
            </Card>

            {/* Password, 2FA & Active Sessions */}
            <Card className="p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-[var(--accent-primary)]" />
                  Change password
                </h2>
                {user?.hasPassword === false && (
                  <Badge variant="default">Google / OTP account (no password set)</Badge>
                )}
              </div>
              {user?.hasPassword === false ? (
                <p className="text-xs text-[var(--text-muted)]">
                  You sign in using Google Sign-In or Email OTP. Use &ldquo;Forgot password&rdquo; on the sign-in screen if you ever want to add a password.
                </p>
              ) : (
                <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Input
                    type="password"
                    required
                    placeholder="Current password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                  />
                  <Input
                    type="password"
                    required
                    minLength={8}
                    placeholder="New password (8+ chars)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                  <Button type="submit" variant="secondary">
                    Update password
                  </Button>
                </form>
              )}
            </Card>

            <Card className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold">Two-factor authentication (TOTP)</h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Protect your private account with an authenticator app.
                  </p>
                </div>
                <Badge variant={user?.twoFactor?.enabled ? 'success' : 'default'}>
                  {user?.twoFactor?.enabled ? 'Enabled' : 'Disabled'}
                </Badge>
              </div>

              {!user?.twoFactor?.enabled ? (
                !twoFaSetup ? (
                  <Button
                    variant="secondary"
                    onClick={async () => {
                      const res = await authApi.setup2fa();
                      setTwoFaSetup(res);
                    }}
                  >
                    Set up two-factor authentication
                  </Button>
                ) : (
                  <div className="space-y-3 rounded-xl bg-[var(--bg-surface-subtle)] p-4">
                    <div className="flex flex-col sm:flex-row gap-4 items-center">
                      <img
                        src={twoFaSetup.qrDataUrl}
                        alt="2FA QR Code"
                        className="h-36 w-36 rounded-xl bg-white p-2"
                      />
                      <div className="space-y-2 text-xs">
                        <div>Scan this QR code in Google Authenticator, Authy, or 1Password.</div>
                        <div className="font-mono break-all text-[var(--text-secondary)]">
                          Secret: {twoFaSetup.secret}
                        </div>
                        <div className="flex gap-2 pt-1">
                          <Input
                            placeholder="6-digit code"
                            value={twoFaCode}
                            onChange={(e) => setTwoFaCode(e.target.value)}
                            className="h-9 w-36 font-mono"
                          />
                          <Button
                            size="sm"
                            onClick={async () => {
                              try {
                                const res = await authApi.enable2fa(twoFaCode);
                                setBackupCodes(res.backupCodes);
                                setTwoFaSetup(null);
                                dispatch(setUser({ ...user, twoFactor: { enabled: true } }));
                                toast.success('Two-factor authentication enabled');
                              } catch (err) {
                                toast.error(getApiErrorMessage(err));
                              }
                            }}
                          >
                            Verify & enable
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                )
              ) : (
                <div className="flex flex-col sm:flex-row gap-2">
                  <Input
                    type="password"
                    placeholder="Current password"
                    value={disablePw}
                    onChange={(e) => setDisablePw(e.target.value)}
                    className="h-9"
                  />
                  <Input
                    placeholder="6-digit TOTP code"
                    value={disableCode}
                    onChange={(e) => setDisableCode(e.target.value)}
                    className="h-9 font-mono"
                  />
                  <Button
                    variant="destructive"
                    onClick={async () => {
                      try {
                        await authApi.disable2fa({ password: disablePw, code: disableCode });
                        dispatch(setUser({ ...user, twoFactor: { enabled: false } }));
                        setDisablePw('');
                        setDisableCode('');
                        toast.success('2FA disabled');
                      } catch (err) {
                        toast.error(getApiErrorMessage(err));
                      }
                    }}
                  >
                    Disable 2FA
                  </Button>
                </div>
              )}

              {backupCodes.length > 0 && (
                <div className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] p-3 text-xs space-y-1.5">
                  <div className="font-semibold">Save your single-use backup codes:</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 font-mono">
                    {backupCodes.map((c) => (
                      <span key={c} className="rounded bg-[var(--bg-surface)] px-2 py-1 text-center">
                        {c}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </Card>

            <Card className="p-6 space-y-3">
              <h2 className="text-base font-semibold">Active sessions</h2>
              <div className="space-y-2">
                {(sessionsData?.sessions || []).map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <Monitor className="h-4 w-4 text-[var(--text-muted)]" />
                      <div>
                        <div className="font-medium flex items-center gap-2">
                          {s.deviceLabel}
                          {s.isCurrent && <Badge variant="success">Current</Badge>}
                        </div>
                        <div className="text-[var(--text-muted)]">
                          Last active {new Date(s.lastUsedAt).toLocaleString()}
                        </div>
                      </div>
                    </div>
                    {!s.isCurrent && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        onClick={async () => {
                          await authApi.revokeSession(s.id);
                          queryClient.invalidateQueries({ queryKey: ['auth-sessions'] });
                          toast.success('Session revoked');
                        }}
                      >
                        <Trash2 className="h-4 w-4 text-[var(--danger)]" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          </TabsContent>

          {/* 2. AUDIO & VIDEO */}
          <TabsContent value="audio_video" className="space-y-4">
            <Card className="p-6 space-y-4">
              <h2 className="text-base font-semibold">Audio defaults</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">Microphone</label>
                  <select
                    value={prefs.preferredMicId}
                    onChange={(e) => {
                      dispatch(updateMediaPrefs({ preferredMicId: e.target.value }));
                      savePreferences('audio', { preferredMicId: e.target.value });
                    }}
                    className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"
                  >
                    <option value="">System default</option>
                    {devices.microphones.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `Microphone ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">Speakers</label>
                  <div className="flex gap-2">
                    <select
                      value={prefs.preferredSpeakerId}
                      onChange={(e) => {
                        dispatch(updateMediaPrefs({ preferredSpeakerId: e.target.value }));
                        savePreferences('audio', { preferredSpeakerId: e.target.value });
                      }}
                      className="h-10 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"
                    >
                      <option value="">System default</option>
                      {devices.speakers.map((d, i) => (
                        <option key={d.deviceId || i} value={d.deviceId}>
                          {d.label || `Speaker ${i + 1}`}
                        </option>
                      ))}
                    </select>
                    <Button
                      variant="secondary"
                      onClick={() => playSpeakerTestTone(prefs.preferredSpeakerId)}
                    >
                      Test
                    </Button>
                  </div>
                </div>
              </div>

              <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4 text-sm">
                <div className="flex items-center justify-between">
                  <span>Noise suppression</span>
                  <Switch
                    checked={prefs.noiseSuppression}
                    onCheckedChange={(v) => {
                      dispatch(updateMediaPrefs({ noiseSuppression: v }));
                      savePreferences('audio', { noiseSuppression: v });
                    }}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span>Echo cancellation</span>
                  <Switch
                    checked={prefs.echoCancellation}
                    onCheckedChange={(v) => {
                      dispatch(updateMediaPrefs({ echoCancellation: v }));
                      savePreferences('audio', { echoCancellation: v });
                    }}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span>Automatic gain control</span>
                  <Switch
                    checked={prefs.autoGainControl}
                    onCheckedChange={(v) => {
                      dispatch(updateMediaPrefs({ autoGainControl: v }));
                      savePreferences('audio', { autoGainControl: v });
                    }}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span>Push-to-talk (Spacebar)</span>
                  <Switch
                    checked={prefs.pushToTalk}
                    onCheckedChange={(v) => {
                      dispatch(updateMediaPrefs({ pushToTalk: v }));
                      savePreferences('audio', { pushToTalk: v });
                    }}
                  />
                </div>
              </div>
            </Card>

            <Card className="p-6 space-y-4">
              <h2 className="text-base font-semibold">Video defaults</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">Camera</label>
                  <select
                    value={prefs.preferredCamId}
                    onChange={(e) => {
                      dispatch(updateMediaPrefs({ preferredCamId: e.target.value }));
                      savePreferences('video', { preferredCameraId: e.target.value });
                    }}
                    className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"
                  >
                    <option value="">System default</option>
                    {devices.cameras.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `Camera ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">
                    Default quality
                  </label>
                  <select
                    value={prefs.videoQuality}
                    onChange={(e) => {
                      dispatch(updateMediaPrefs({ videoQuality: e.target.value }));
                      savePreferences('video', { defaultQuality: e.target.value });
                    }}
                    className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"
                  >
                    {Object.values(VIDEO_QUALITY_PRESETS).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">
                    Background effect
                  </label>
                  <select
                    value={prefs.backgroundEffect || 'none'}
                    onChange={(e) => {
                      dispatch(updateMediaPrefs({ backgroundEffect: e.target.value }));
                      savePreferences('video', { backgroundEffect: e.target.value });
                    }}
                    className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"
                  >
                    <option value="none">None</option>
                    <option value="blur">Background blur</option>
                  </select>
                </div>
              </div>

              <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4 text-sm">
                <div className="flex items-center justify-between">
                  <span>Mirror local camera preview</span>
                  <Switch
                    checked={prefs.mirrorVideo}
                    onCheckedChange={(v) => {
                      dispatch(updateMediaPrefs({ mirrorVideo: v }));
                      savePreferences('video', { mirrorVideo: v });
                    }}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span>Bandwidth saver mode</span>
                  <Switch
                    checked={prefs.bandwidthSaver}
                    onCheckedChange={(v) => {
                      dispatch(updateMediaPrefs({ bandwidthSaver: v }));
                      savePreferences('video', { bandwidthSaver: v });
                    }}
                  />
                </div>
              </div>
            </Card>

            <Card className="p-6 space-y-4">
              <div>
                <h2 className="text-base font-semibold flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[var(--accent-primary)]" />
                  Connection & device diagnostics
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Test your selected microphone input level, camera preview, and browser network status.
                </p>
              </div>
              <DiagnosticsPanel />
            </Card>
          </TabsContent>

          {/* 3. MEETING */}
          <TabsContent value="meeting">
            <Card className="p-6 space-y-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">Default meeting behavior</h2>
                <Link to="/schedule" className="text-xs font-medium text-[var(--accent-primary)] hover:underline">
                  Manage meeting templates →
                </Link>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">Default layout</label>
                  <select
                    value={userPrefs.meeting?.defaultLayout || 'auto'}
                    onChange={(e) => savePreferences('meeting', { defaultLayout: e.target.value })}
                    className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"
                  >
                    <option value="auto">Auto adaptive</option>
                    <option value="gallery">Gallery grid</option>
                    <option value="speaker">Active speaker</option>
                    <option value="focus">Focus view</option>
                    <option value="sidebar">Sidebar strip</option>
                    <option value="presentation">Presentation</option>
                    <option value="spotlight">Spotlight</option>
                    <option value="compact">Compact view</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">Caption language</label>
                  <select
                    value={prefs.captionLanguage || 'en-US'}
                    onChange={(e) => {
                      dispatch(updateMediaPrefs({ captionLanguage: e.target.value }));
                      savePreferences('meeting', { captionLanguage: e.target.value });
                    }}
                    className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"
                  >
                    {CAPTION_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
                <div className="flex items-center justify-between">
                  <span>Join meetings with microphone muted</span>
                  <Switch
                    checked={prefs.micMuted}
                    onCheckedChange={(v) => {
                      dispatch(updateMediaPrefs({ micMuted: v }));
                      savePreferences('meeting', { muteOnJoin: v });
                    }}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span>Join meetings with camera off</span>
                  <Switch
                    checked={prefs.camOff}
                    onCheckedChange={(v) => {
                      dispatch(updateMediaPrefs({ camOff: v }));
                      savePreferences('meeting', { cameraOffOnJoin: v });
                    }}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span>Enable live captions automatically</span>
                  <Switch
                    checked={prefs.captionsEnabled}
                    onCheckedChange={(v) => {
                      dispatch(updateMediaPrefs({ captionsEnabled: v }));
                      savePreferences('meeting', { captionsEnabled: v });
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div>Auto-minimize meeting on tab switch</div>
                    <div className="text-xs text-[var(--text-muted)]">
                      Automatically float an active-speaker Picture-in-Picture window when switching browser tabs or apps where supported. Note: mobile OS rules (especially iOS Safari) may pause background camera or screen sharing while minimized.
                    </div>
                  </div>
                  <Switch
                    checked={
                      typeof userPrefs.meeting?.autoMinimizeOnTabSwitch === 'boolean'
                        ? userPrefs.meeting.autoMinimizeOnTabSwitch
                        : prefs.autoPipOnTabSwitch ?? true
                    }
                    onCheckedChange={(v) => {
                      dispatch(updateMediaPrefs({ autoPipOnTabSwitch: v }));
                      savePreferences('meeting', { autoMinimizeOnTabSwitch: v });
                    }}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span>Participant join chimes</span>
                  <Switch
                    checked={userPrefs.meeting?.notificationsSound !== false}
                    onCheckedChange={(v) => savePreferences('meeting', { notificationsSound: v })}
                  />
                </div>
              </div>
            </Card>
          </TabsContent>

          {/* 4. RECORDING */}
          <TabsContent value="recording" className="space-y-4">
            <GoogleDriveCard />
            <CloudStorageCards />

            <Card className="p-6 space-y-4 text-sm">
              <h2 className="text-base font-semibold">Recording preferences</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs text-[var(--text-secondary)]">Default format</label>
                  <select
                    value={userPrefs.recording?.defaultMode || 'video'}
                    onChange={(e) => savePreferences('recording', { defaultMode: e.target.value })}
                    className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"
                  >
                    <option value="video">Video + Audio</option>
                    <option value="audio_only">Audio only</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs text-[var(--text-secondary)]">Access control</label>
                  <select
                    value={userPrefs.recording?.defaultAccessPolicy || 'host_only'}
                    onChange={(e) =>
                      savePreferences('recording', { defaultAccessPolicy: e.target.value })
                    }
                    className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"
                  >
                    <option value="host_only">Host only</option>
                    <option value="participants">Participants</option>
                    <option value="invited">Invited attendees</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs text-[var(--text-secondary)]">Retention (days)</label>
                  <Input
                    type="number"
                    min={1}
                    max={365}
                    defaultValue={userPrefs.recording?.retentionDays || 30}
                    onBlur={(e) =>
                      savePreferences('recording', { retentionDays: Number(e.target.value) || 30 })
                    }
                  />
                </div>
              </div>
            </Card>
          </TabsContent>

          {/* 5. NOTIFICATIONS & MEETING REMINDERS */}
          <TabsContent value="notifications">
            <Card className="p-6 space-y-5 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold">Meeting Reminders &amp; Notifications</h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Configure when and how Meridian reminds you before scheduled meetings. Critical security alerts always remain enabled.
                  </p>
                </div>
                {!reminderPolicy.enabled && (
                  <Badge variant="danger">Reminders disabled by administrator</Badge>
                )}
              </div>

              <div className="space-y-4 border-t border-[var(--border-subtle)] pt-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="font-medium">Enable meeting reminders</div>
                    <div className="text-xs text-[var(--text-muted)]">
                      Receive timed reminders ahead of upcoming scheduled calls.
                    </div>
                  </div>
                  <Switch
                    checked={notifPrefs.meetingRemindersEnabled}
                    disabled={!reminderPolicy.enabled}
                    onCheckedChange={(v) =>
                      savePreferences('notifications', { meetingRemindersEnabled: v })
                    }
                  />
                </div>

                {/* Default reminder timings */}
                <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/40 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">Default reminder timings</span>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      Select one or more timings
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {reminderPolicy.availableTimings.map((m) => {
                      const active = notifPrefs.reminderTimings.includes(m);
                      return (
                        <button
                          key={m}
                          type="button"
                          disabled={!reminderPolicy.enabled || !notifPrefs.meetingRemindersEnabled}
                          onClick={() => {
                            const next = active
                              ? notifPrefs.reminderTimings.filter((x) => x !== m)
                              : [...notifPrefs.reminderTimings, m].sort((a, b) => b - a);
                            if (!next.length) {
                              toast.info('Keep at least one default reminder timing selected.');
                              return;
                            }
                            savePreferences('notifications', { reminderTimings: next });
                          }}
                          className={`rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                            active
                              ? 'bg-[var(--accent-primary)] text-white'
                              : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)]'
                          }`}
                        >
                          {formatReminderTimingLabel(m)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Timezone preference */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="font-medium">Preferred reminder timezone</div>
                    <div className="text-xs text-[var(--text-muted)]">
                      All email &amp; in-app reminder timestamps are formatted in this timezone.
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={notifPrefs.timezone}
                      onChange={(e) =>
                        savePreferences('notifications', { timezone: e.target.value })
                      }
                      className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs"
                    >
                      {[...new Set([notifPrefs.timezone, ...COMMON_TIMEZONES])].map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-9 text-xs"
                      onClick={() =>
                        savePreferences('notifications', { timezone: getDetectedTimeZone() })
                      }
                    >
                      Use device TZ
                    </Button>
                  </div>
                </div>

                {/* Delivery Channels */}
                <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium flex items-center gap-2">
                        <span>Email reminders</span>
                        {!reminderPolicy.channels?.email && (
                          <Badge variant="default">Unavailable (Admin disabled)</Badge>
                        )}
                      </div>
                      <div className="text-xs text-[var(--text-muted)]">
                        Receive scheduled invites, updates, and timed reminders via email.
                      </div>
                    </div>
                    <Switch
                      checked={reminderPolicy.channels?.email ? notifPrefs.emailEnabled : false}
                      disabled={!reminderPolicy.enabled || !reminderPolicy.channels?.email}
                      onCheckedChange={(v) => savePreferences('notifications', { emailEnabled: v })}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium flex items-center gap-2">
                        <span>In-app notifications</span>
                        {!reminderPolicy.channels?.inApp && (
                          <Badge variant="default">Unavailable (Admin disabled)</Badge>
                        )}
                      </div>
                      <div className="text-xs text-[var(--text-muted)]">
                        Persist alerts in Notification Center and deliver in real time over Socket.IO.
                      </div>
                    </div>
                    <Switch
                      checked={reminderPolicy.channels?.inApp ? notifPrefs.inAppEnabled : false}
                      disabled={!reminderPolicy.enabled || !reminderPolicy.channels?.inApp}
                      onCheckedChange={(v) => savePreferences('notifications', { inAppEnabled: v })}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium flex items-center gap-2">
                        <span>Browser notifications</span>
                        {!reminderPolicy.channels?.browser && (
                          <Badge variant="default">Unavailable (Admin disabled)</Badge>
                        )}
                        {browserSupported && browserPerm === 'denied' && (
                          <Badge variant="danger">Blocked in browser</Badge>
                        )}
                        {browserSupported && browserPerm === 'granted' && notifPrefs.browserNotifications && (
                          <Badge variant="success">Allowed</Badge>
                        )}
                        {!browserSupported && <Badge variant="default">Unsupported</Badge>}
                      </div>
                      <div className="text-xs text-[var(--text-muted)]">
                        Show desktop notifications for upcoming meeting reminders &amp; backgrounded chat alerts when an app tab is open.
                      </div>
                    </div>
                    <Switch
                      checked={
                        reminderPolicy.channels?.browser && browserPerm !== 'denied'
                          ? notifPrefs.browserNotifications
                          : false
                      }
                      disabled={
                        !browserSupported ||
                        !reminderPolicy.enabled ||
                        !reminderPolicy.channels?.browser ||
                        browserPerm === 'denied'
                      }
                      onCheckedChange={handleToggleBrowserNotifications}
                    />
                  </div>
                </div>

                <div className="border-t border-[var(--border-subtle)] pt-4 space-y-3">
                  <div className="font-medium">Real-time chat toast notifications</div>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-medium">Message preview level</div>
                      <div className="text-xs text-[var(--text-muted)]">
                        Choose whether incoming chat toasts display message content when the chat panel is closed.
                      </div>
                    </div>
                    <select
                      value={userPrefs.notifications?.chatPreviewMode || 'full'}
                      onChange={(e) =>
                        savePreferences('notifications', { chatPreviewMode: e.target.value })
                      }
                      className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs"
                    >
                      <option value="full">Show sender &amp; message preview</option>
                      <option value="sender_only">Show sender name only</option>
                      <option value="hidden">Hide chat toasts completely</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium">Mute chat notifications</div>
                      <div className="text-xs text-[var(--text-muted)]">
                        Silence in-meeting toast popups while keeping unread badges active.
                      </div>
                    </div>
                    <Switch
                      checked={Boolean(userPrefs.notifications?.muteChatToasts)}
                      onCheckedChange={(v) => savePreferences('notifications', { muteChatToasts: v })}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium">Mute notifications during screen sharing</div>
                      <div className="text-xs text-[var(--text-muted)]">
                        Automatically suppress incoming message popups while you present your screen.
                      </div>
                    </div>
                    <Switch
                      checked={Boolean(userPrefs.notifications?.muteDuringScreenShare)}
                      onCheckedChange={(v) =>
                        savePreferences('notifications', { muteDuringScreenShare: v })
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 border-t border-[var(--border-subtle)] pt-3">
                    <div>
                      <div className="font-medium">External AI processing (Groq / Gemini)</div>
                      <div className="text-xs text-[var(--text-muted)]">
                        Allow sending your meeting transcripts to external AI providers for summaries &amp; Q&amp;A. When off, only local extractive processing runs.
                      </div>
                    </div>
                    <Switch
                      checked={userPrefs.privacy?.allowExternalAi !== false}
                      onCheckedChange={(v) => savePreferences('privacy', { allowExternalAi: v })}
                    />
                  </div>
                </div>
              </div>
            </Card>

            <Card className="p-6 space-y-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold">Newsletter &amp; Email Preferences</h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    Opt-in product updates and announcements. Separate from required security, OTP, and meeting notifications.
                  </p>
                </div>
                <Badge variant={myNewsletterStatus?.subscribed ? 'success' : 'default'}>
                  {myNewsletterStatus?.subscribed ? 'Subscribed' : 'Not subscribed'}
                </Badge>
              </div>

              {myNewsletterStatus?.subscribed ? (
                <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
                  {[
                    ['productUpdates', 'Product updates & release notes'],
                    ['featureAnnouncements', 'New feature announcements'],
                    ['newsletters', 'Periodic Meridian newsletter'],
                    ['occasionalPromotions', 'Occasional special invitations'],
                  ].map(([key, label]) => (
                    <div key={key} className="flex items-center justify-between gap-4">
                      <span>{label}</span>
                      <Switch
                        checked={Boolean(myNewsletterStatus.preferences?.[key])}
                        onCheckedChange={async (v) => {
                          try {
                            await newsletterApi.myPreferences({
                              preferences: {
                                ...myNewsletterStatus.preferences,
                                [key]: v,
                              },
                            });
                            queryClient.invalidateQueries({ queryKey: ['my-newsletter-status'] });
                            toast.success('Newsletter preference updated');
                          } catch (err) {
                            toast.error(getApiErrorMessage(err));
                          }
                        }}
                      />
                    </div>
                  ))}
                  <div className="pt-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await newsletterApi.myPreferences({ unsubscribe: true });
                          queryClient.invalidateQueries({ queryKey: ['my-newsletter-status'] });
                          toast.success('Unsubscribed from newsletter emails');
                        } catch (err) {
                          toast.error(getApiErrorMessage(err));
                        }
                      }}
                    >
                      Unsubscribe from all newsletters
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="text-xs text-[var(--text-muted)]">
                    Explicit consent required before receiving optional newsletters.
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        await newsletterApi.mySubscribe({ consent: true, source: 'preference_center' });
                        queryClient.invalidateQueries({ queryKey: ['my-newsletter-status'] });
                        toast.success('Subscribed to Meridian newsletter updates');
                      } catch (err) {
                        toast.error(getApiErrorMessage(err));
                      }
                    }}
                  >
                    Subscribe to updates
                  </Button>
                </div>
              )}
            </Card>
          </TabsContent>

          {/* 6. APPEARANCE */}
          <TabsContent value="appearance">
            <Card className="p-6 space-y-4 text-sm">
              <h2 className="text-base font-semibold">Theme & Motion</h2>
              <div className="grid grid-cols-3 gap-3">
                {['light', 'dark', 'system'].map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => {
                      dispatch(setThemePreference(opt));
                      savePreferences('appearance', { theme: opt });
                    }}
                    className={`rounded-xl border p-4 text-center capitalize cursor-pointer transition-colors ${
                      theme.preference === opt
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] font-semibold'
                        : 'border-[var(--border-subtle)] hover:bg-[var(--bg-surface-subtle)]'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between pt-2">
                <div>
                  <div className="font-medium">Reduced motion</div>
                  <div className="text-xs text-[var(--text-muted)]">
                    Minimizes interface transitions and reaction motion
                  </div>
                </div>
                <Switch
                  checked={theme.reducedMotion}
                  onCheckedChange={(v) => {
                    dispatch(setReducedMotion(v));
                    savePreferences('appearance', { reducedMotion: v });
                  }}
                />
              </div>
            </Card>
          </TabsContent>

          {/* 7. LEGAL & PRIVACY */}
          <TabsContent value="legal">
            <LegalPrivacySection
              user={user}
              driveStatus={driveStatus}
              onNavigateSettingsTab={(nextTab) => {
                setActiveTab(nextTab);
                setSearchParams({ tab: nextTab }, { replace: true });
              }}
            />
          </TabsContent>
        </Tabs>
      </main>

      <LegalFooter />
    </div>
  );
}
