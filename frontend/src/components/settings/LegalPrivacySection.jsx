import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  History,
  Lock,
  Scale,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { authApi, legalApi, usersApi } from '@/api/endpoints';
import { clearStoredAuthTokens, getApiErrorMessage } from '@/api/client';
import { clearUser } from '@/store/authSlice';
import { EmailOtpCard } from '@/components/auth/EmailOtpCard';
import { LEGAL_LINKS } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge, Card } from '@/components/ui/surfaces';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export function LegalPrivacySection({ user, driveStatus, onNavigateSettingsTab }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [reacceptTerms, setReacceptTerms] = useState(false);
  const [reacceptPrivacy, setReacceptPrivacy] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteActionProofToken, setDeleteActionProofToken] = useState('');
  const [deleteOtpChallenge, setDeleteOtpChallenge] = useState(null);
  const [sendingDeleteOtp, setSendingDeleteOtp] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  const { data: acceptanceData, isLoading: loadingAcceptances } = useQuery({
    queryKey: ['my-legal-acceptances'],
    queryFn: legalApi.myAcceptances,
  });

  const acceptMutation = useMutation({
    mutationFn: () =>
      legalApi.accept({
        acceptedTerms: true,
        acknowledgedPrivacy: true,
        termsVersion: acceptanceData?.requiredVersions?.terms,
        privacyVersion: acceptanceData?.requiredVersions?.privacy,
        recordingPolicyVersion: acceptanceData?.requiredVersions?.recording,
        source: 'settings',
      }),
    onSuccess: () => {
      toast.success('Updated legal policies accepted');
      setReacceptTerms(false);
      setReacceptPrivacy(false);
      queryClient.invalidateQueries({ queryKey: ['my-legal-acceptances'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deleteAccountMutation = useMutation({
    mutationFn: () =>
      usersApi.deleteAccount({
        ...(deleteActionProofToken
          ? { actionProofToken: deleteActionProofToken }
          : { password: deletePassword }),
        confirmText: deleteConfirmText.trim(),
      }),
    onSuccess: () => {
      clearStoredAuthTokens();
      dispatch(clearUser());
      queryClient.clear();
      setDeleteDialogOpen(false);
      toast.success('Your account and Meridian personal data have been deleted');
      navigate('/login', { replace: true });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Unable to delete account')),
  });

  const currentAcc = acceptanceData?.currentAcceptance;
  const requiredVersions = acceptanceData?.requiredVersions;

  return (
    <div className="space-y-4 text-sm">
      {/* 1. Legal Policy Library */}
      <Card className="p-6 space-y-4">
        <div className="flex items-start gap-3">
          <Scale className="h-5 w-5 text-[var(--accent-primary)] shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-semibold">Legal &amp; Privacy Policies</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Review how Meridian handles authentication, meetings, LiveKit media routing, Google Drive
              recordings, cookies, and data deletion.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {LEGAL_LINKS.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] px-3.5 py-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] transition-colors"
            >
              <span className="flex items-center gap-2">
                <FileText className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                {item.label}
              </span>
              <ExternalLink className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            </Link>
          ))}
        </div>
      </Card>

      {/* 2. Policy Acceptance Status & History */}
      <Card className="p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">Your Policy Acceptance Record</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Versioned record of Terms and Conditions acceptance and Privacy Policy acknowledgment.
            </p>
          </div>
          {!loadingAcceptances && acceptanceData && (
            <Badge variant={acceptanceData.needsReacceptance ? 'warning' : 'success'}>
              {acceptanceData.needsReacceptance ? (
                'Update available'
              ) : (
                <>
                  <CheckCircle2 className="h-3 w-3" />
                  Up to date
                </>
              )}
            </Badge>
          )}
        </div>

        {loadingAcceptances ? (
          <div className="text-xs text-[var(--text-muted)]">Checking acceptance status...</div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl bg-[var(--bg-surface-subtle)]/70 p-3.5 text-xs">
              <div>
                <div className="text-[var(--text-muted)]">Accepted Terms Version</div>
                <div className="font-mono font-semibold mt-0.5">
                  {currentAcc?.termsVersion ? `v${currentAcc.termsVersion}` : 'Not recorded'}
                </div>
              </div>
              <div>
                <div className="text-[var(--text-muted)]">Acknowledged Privacy Version</div>
                <div className="font-mono font-semibold mt-0.5">
                  {currentAcc?.privacyVersion ? `v${currentAcc.privacyVersion}` : 'Not recorded'}
                </div>
              </div>
              <div>
                <div className="text-[var(--text-muted)]">Accepted On</div>
                <div className="font-medium mt-0.5">
                  {currentAcc?.acceptedAt
                    ? new Date(currentAcc.acceptedAt).toLocaleString()
                    : 'Pending'}
                </div>
              </div>
            </div>

            {acceptanceData?.needsReacceptance && (
              <div className="space-y-3 rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] p-4 text-xs">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 text-[var(--warning)]" />
                  Updated policy versions published (Terms v{requiredVersions?.terms}, Privacy v
                  {requiredVersions?.privacy})
                </div>

                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reacceptTerms}
                    onChange={(e) => setReacceptTerms(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[var(--accent-primary)]"
                  />
                  <span>
                    I accept the{' '}
                    <Link to="/terms" className="font-semibold text-[var(--accent-primary)] underline">
                      Terms and Conditions (v{requiredVersions?.terms})
                    </Link>
                  </span>
                </label>

                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reacceptPrivacy}
                    onChange={(e) => setReacceptPrivacy(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[var(--accent-primary)]"
                  />
                  <span>
                    I acknowledge the{' '}
                    <Link
                      to="/privacy-policy"
                      className="font-semibold text-[var(--accent-primary)] underline"
                    >
                      Privacy Policy (v{requiredVersions?.privacy})
                    </Link>
                  </span>
                </label>

                <Button
                  size="sm"
                  disabled={!reacceptTerms || !reacceptPrivacy}
                  loading={acceptMutation.isPending}
                  onClick={() => acceptMutation.mutate()}
                >
                  Record acceptance
                </Button>
              </div>
            )}

            {(acceptanceData?.history || []).length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-xs font-medium text-[var(--text-muted)] flex items-center gap-1.5">
                  <History className="h-3.5 w-3.5" />
                  Acceptance history
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
                  {acceptanceData.history.map((item) => (
                    <div
                      key={item._id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] px-3 py-2"
                    >
                      <span>
                        Terms <strong className="font-mono">v{item.termsVersion}</strong> · Privacy{' '}
                        <strong className="font-mono">v{item.privacyVersion}</strong> ({item.source})
                      </span>
                      <span className="text-[var(--text-muted)]">
                        {new Date(item.acceptedAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </Card>

      {/* 3. Privacy Controls Summary */}
      <Card className="p-6 space-y-3">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <Lock className="h-4 w-4 text-[var(--accent-primary)]" />
          Privacy Controls &amp; Storage Ownership
        </h2>
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          {driveStatus?.connected
            ? `Your Google Drive (${driveStatus.email}) is connected using narrow drive.file permission. Meridian cannot read unrelated Drive files, and deleting Meridian metadata or deleting your account does not delete files already stored inside your personal Google Drive.`
            : 'No Google Drive account is currently connected. You can manage notifications, Drive credentials, and meeting history deletion at any time.'}
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => onNavigateSettingsTab?.('notifications')}
          >
            Notification preferences
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => onNavigateSettingsTab?.('recording')}
          >
            Google Drive connection
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => navigate('/history')}>
            Manage meeting history
          </Button>
        </div>
      </Card>

      {/* 4. Permanent Account Deletion */}
      <Card className="p-6 border-[var(--danger)]/35 space-y-3">
        <div className="flex items-start gap-3">
          <ShieldAlert className="h-5 w-5 text-[var(--danger)] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[var(--danger)]">
              Delete account &amp; personal data
            </h2>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Permanently deletes your active sessions, Google Drive OAuth credentials, notifications,
              personal meeting notes, custom templates, uploaded files, and application-stored
              recordings, and scrubs your profile details. Video files already uploaded to your
              personal Google Drive stay in your Google account under your direct control.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <Link to="/data-deletion" className="text-xs text-[var(--accent-primary)] hover:underline">
            Read full Data Deletion Policy
          </Link>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => setDeleteDialogOpen(true)}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete my account
          </Button>
        </div>
      </Card>

      {/* Account Deletion Confirmation Dialog */}
      <Dialog
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          setDeleteDialogOpen(open);
          if (!open) {
            setDeletePassword('');
            setDeleteActionProofToken('');
            setDeleteOtpChallenge(null);
            setDeleteConfirmText('');
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-[var(--danger)]">Permanently delete your account?</DialogTitle>
            <DialogDescription>
              This cannot be undone. Your Meridian profile, sessions, Google Drive OAuth tokens,
              personal notes, notifications, and app-stored recordings will be removed. Recordings
              already saved inside your Google Drive remain in your Google Drive account.
            </DialogDescription>
          </DialogHeader>

          {user?.hasPassword === false && !deleteActionProofToken ? (
            <div className="space-y-3 pt-1">
              <p className="text-xs text-[var(--text-secondary)]">
                Your account signs in with Google / Email OTP without a password. Verify a 6-digit security OTP sent to{' '}
                <strong>{user?.email}</strong> to authorize permanent account deletion.
              </p>
              {!deleteOtpChallenge ? (
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setDeleteDialogOpen(false)}>
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    loading={sendingDeleteOtp}
                    onClick={async () => {
                      setSendingDeleteOtp(true);
                      try {
                        const res = await authApi.requestOtp({ purpose: 'sensitive_action' });
                        setDeleteOtpChallenge(res);
                        toast.success(`Security OTP sent to ${user?.email}`);
                      } catch (err) {
                        toast.error(getApiErrorMessage(err));
                      } finally {
                        setSendingDeleteOtp(false);
                      }
                    }}
                  >
                    Send security OTP
                  </Button>
                </div>
              ) : (
                <EmailOtpCard
                  email={user?.email}
                  purpose="sensitive_action"
                  title="Verify deletion code"
                  initialExpiresAt={deleteOtpChallenge.expiresAt}
                  initialResendAt={deleteOtpChallenge.resendAvailableAt}
                  onVerified={(res) => {
                    if (res?.actionProofToken) {
                      setDeleteActionProofToken(res.actionProofToken);
                      toast.success('Deletion authorized. Type DELETE below to finish.');
                    }
                  }}
                  onCancel={() => setDeleteDialogOpen(false)}
                />
              )}
            </div>
          ) : (
            <form
              className="space-y-3 pt-1"
              onSubmit={(e) => {
                e.preventDefault();
                deleteAccountMutation.mutate();
              }}
            >
              {deleteActionProofToken ? (
                <div className="rounded-lg bg-[var(--success-soft)]/50 px-3 py-2 text-xs text-[var(--success)]">
                  Email OTP verified for account deletion.
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">
                    Current password
                  </label>
                  <Input
                    type="password"
                    required
                    value={deletePassword}
                    onChange={(e) => setDeletePassword(e.target.value)}
                    placeholder="Enter your password"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)]">
                  Type <span className="font-mono font-semibold text-[var(--text-primary)]">DELETE</span>{' '}
                  to confirm
                </label>
                <Input
                  required
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="DELETE"
                  className="font-mono"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setDeleteDialogOpen(false)}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={
                    (!deletePassword && !deleteActionProofToken) ||
                    deleteConfirmText.trim() !== 'DELETE'
                  }
                  loading={deleteAccountMutation.isPending}
                >
                  Permanently delete account
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
