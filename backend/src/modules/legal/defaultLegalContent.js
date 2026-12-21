export const DEFAULT_EFFECTIVE_DATE = new Date('2026-12-18T00:00:00.000Z');

export const LEGAL_DOC_ORDER = [
  'privacy-policy',
  'terms',
  'recording-policy',
  'cookie-policy',
  'data-deletion',
  'acceptable-use',
  'contact',
];

export const DEFAULT_LEGAL_DOCUMENTS = [
  {
    slug: 'privacy-policy',
    title: 'Privacy Policy',
    version: '1.0.0',
    changeNote: 'Initial release reflecting Meridian private video conferencing architecture.',
    summary:
      'Explains what personal, meeting, media, recording, and integration data {{applicationName}} collects, how it is processed and secured, and the controls available to account holders and meeting participants.',
    sections: [
      {
        id: 'overview-operator',
        heading: '1. Overview and Service Operator',
        body: `{{applicationName}} is a private, invitation-driven video conferencing application operated by {{legalEntityName}} (operating in {{countryOfOperation}}). It is designed for private meetings rather than public social discovery or commercial directories.

For privacy inquiries or data requests, contact {{privacyEmail}} (or general contact at {{contactEmail}}).`,
      },
      {
        id: 'information-collected',
        heading: '2. Information We Collect',
        body: `Depending on whether you register an account, join as an invited participant or guest, or connect optional integrations, {{applicationName}} processes the following categories of information:

- Account & Profile Information: Display name, lowercase email address, password hash (salted bcrypt, never stored in plaintext), personal meeting code, account role (owner or member), optional avatar image URL and avatar accent color, and optional Two-Factor Authentication (TOTP) secrets (encrypted at rest using AES-256-GCM) and single-use backup code hashes.
- Authentication & Session Records: Refresh token hashes (SHA-256), HTTP user-agent strings parsed into generic device/browser labels (for example, "Chrome on Windows"), IP address at session creation, last-used timestamps, session revocation status, and password reset token hashes (30-minute expiry).
- Meeting & Participant Metadata: Meeting titles, descriptions, access policies (open, authenticated only, or invite only), waiting room state, host/co-host role assignments, display names entered at pre-join, participant join/leave timestamps, duration, moderation audit events (mute, camera restrictions, host transfers, removals, blocks), and scheduled meeting details including invitee email addresses.
- Real-Time Audio, Video, and Screen Sharing: Live microphone audio, webcam video, and shared screens/tabs/windows transmitted during meetings. Audio and video streams are routed in real time through LiveKit Cloud. Note: transport uses standard WebRTC encryption (DTLS-SRTP), not end-to-end encryption (E2EE) with client-only keys.
- Chat, Activities, & Personal Notes: Public chat messages, host announcements, private direct messages inside meetings, poll questions and votes, Q&A questions and upvotes, shared whiteboard drawing objects, reaction events, and private personal meeting notes (scoped exclusively to the authoring signed-in user).
- Recordings, Captions, & Transcripts: Live speech-to-text captions submitted during meetings, speaker-attributed transcript segments (default retention: 90 days, configurable from 1 to 730 days via MongoDB TTL), AI-generated meeting summaries and action items (when triggered), recording metadata (title, mode, duration, file size, consent acknowledgments), and uploaded recording media.
- Google Drive Integration Data: When you explicitly connect your Google account, we store your Google account email, Google subject ID, granted OAuth scope string, selected destination folder ID and folder name, connection status, and AES-256-GCM encrypted OAuth access and refresh tokens strictly associated with your user account.
- Uploaded Chat Attachments & Files: File names, MIME types, byte sizes, Cloudinary public IDs, and owner identities for chat attachments (up to 10 MB per allowed file type) or optional application-managed recordings.
- Device & Preference Settings: Browser-detected camera, microphone, and speaker IDs, video quality and noise-suppression settings, theme/reduced-motion choices, notification preferences, and client-side WebRTC network quality indicators during calls.`,
      },
      {
        id: 'google-drive-distinction',
        heading: '3. Google Drive Connection & Scope Limitations',
        body: `{{applicationName}} implements user-owned Google Drive storage so each host (or authorized co-host) saves recordings directly to their own Google Drive rather than a shared platform account.

- Narrow OAuth Permissions Only: Our Google OAuth flow requests only the non-restricted scopes "https://www.googleapis.com/auth/drive.file" and "https://www.googleapis.com/auth/userinfo.email".
- No Access to Your Full Drive: Because we use "drive.file", {{applicationName}} does NOT have permission to read, list, modify, or delete arbitrary files already in your Google Drive. It can only create/manage folders and recording files created by or explicitly opened through {{applicationName}}.
- Credential Isolation & Privacy: Your encrypted OAuth tokens are stored exclusively under your user record in MongoDB, are never sent to the browser frontend, are never shared with other users, and are inaccessible to the platform administrator. Recordings uploaded to your Google Drive remain private to your Google account unless you share them inside Google Drive.
- Metadata vs. Drive Files: {{applicationName}} stores recording metadata (meeting link, duration, size, destination folder name, and Drive file link) in MongoDB so you can view your library. Deleting metadata from {{applicationName}} (or deleting your account) differs from deleting the underlying video file in your personal Google Drive, as explained in our Data Deletion Policy.`,
      },
      {
        id: 'how-we-use-data',
        heading: '4. How We Use Information',
        body: `We use the collected information strictly to operate and protect {{applicationName}}, including:

- Authenticating users, preventing unauthorized room access, and maintaining active sessions.
- Establishing WebRTC media rooms via LiveKit Cloud and syncing real-time chat, polls, Q&A, whiteboard, waiting room admissions, and host controls over Socket.IO.
- Sending scheduled meeting invitations (including .ics calendar attachments), meeting reminders, Email OTP verification codes, password reset links, security alerts, and recording status notifications via HTTPS email APIs (Brevo Transactional REST API v3 or Gmail REST API v1, respecting your notification preferences).
- Processing recording uploads to your chosen destination (your Google Drive or, if enabled, authenticated Cloudinary application storage) via our MongoDB-backed background worker queue.
- Generating meeting summaries and transcript Q&A responses asynchronously when requested.
- Maintaining security and operational audit logs (AdminAuditLog and MeetingAuditEvent) to investigate abuse or unauthorized administrative actions.`,
      },
      {
        id: 'third-party-services',
        heading: '5. Infrastructure & Third-Party Service Providers',
        body: `To deliver core conferencing capabilities without operating custom media relays or commercial tracking networks, {{applicationName}} integrates only with the infrastructure providers configured on your deployment:

- LiveKit Cloud: Real-time WebRTC audio, video, screen-sharing routing, and (when configured) server-side Egress recording capture.
- MongoDB Atlas: Persistent database storage for user accounts, sessions, meetings, chat, transcripts, legal records, notifications, and background job queues.
- Google Drive API (Google LLC): Optional per-user OAuth connection for saving meeting recordings into the recording owner's chosen Drive folder. Use of Google user data adheres to the limited purpose of recording storage and management requested by the user.
- Cloudinary: Signed private/authenticated storage for in-meeting chat attachments and, when explicitly configured and chosen, application-managed recording storage (with 900-second time-limited signed access URLs).
- Brevo REST API v3 / Gmail API v1 (HTTPS): Transactional email delivery for meeting invites, reminders, Email OTP verification, password resets, and security alerts (and opt-in newsletters where explicitly consented).
- OpenAI / Google Gemini (Optional): If API keys are configured by the operator and a meeting summary or transcript Q&A is triggered, transcript text (truncated up to 28,000 characters) is sent to the configured AI provider; if neither key is configured or external requests fail, {{applicationName}} falls back to an on-server deterministic extractive summary with zero external AI calls.
- Application Hosting: Frontend delivery via Vercel and backend API / worker hosting via Render (or operator-configured servers).`,
      },
      {
        id: 'security-measures',
        heading: '6. Data Security & Honest Technical Boundaries',
        body: `We apply practical application security controls aligned with our codebase:

- Passwords hashed with bcrypt; refresh tokens and 2FA backup codes hashed with SHA-256.
- HTTP-only cookies for web authentication, rate limiting on authentication and admin endpoints, Helmet HTTP security headers, and strict backend ownership checks on meetings, recordings, notes, and admin routes.
- AES-256-GCM encryption at rest for user Google Drive OAuth tokens and 2FA TOTP secrets.
- No Absolute Guarantees: No internet transmission or cloud storage architecture is 100% immune from compromise. Because media is routed through LiveKit Cloud without client-managed E2EE keys and transcripts/chats reside in MongoDB when enabled, you should not rely on {{applicationName}} for classified or legally privileged communications requiring zero-knowledge hardware E2EE.`,
      },
      {
        id: 'retention-and-rights',
        heading: '7. Data Retention, User Rights, and Contact',
        body: `Active sessions automatically expire via MongoDB TTL indexes after 30 days (or immediately upon logout, password change, or revocation). Recordings default to a 30-day retention setting (1–365 days configurable) and transcripts default to 90 days (1–730 days configurable) when expiration is applied.

Depending on your jurisdiction, you may have rights to access, correct, export (transcripts and .ics calendar events), disconnect integrations, or delete your personal data. You can exercise profile updates, password/2FA controls, Drive disconnection, history deletion/archiving, and account deletion directly in Personal Settings, or contact {{privacyEmail}} for assistance. Formal legal review may be required to confirm statutory obligations under local privacy laws in {{countryOfOperation}}.`,
      },
    ],
  },
  {
    slug: 'terms',
    title: 'Terms and Conditions',
    version: '1.0.0',
    changeNote: 'Initial published Terms and Conditions.',
    summary:
      'Governs access to and use of {{applicationName}}, including account responsibilities, meeting host and participant duties, acceptable behavior, third-party integrations, and liability boundaries.',
    sections: [
      {
        id: 'acceptance',
        heading: '1. Acceptance of Terms',
        body: `By registering an account on {{applicationName}} or joining a meeting hosted on {{applicationName}}, you agree to be bound by these Terms and Conditions and acknowledge our Privacy Policy, Recording and Consent Policy, Cookie Policy, and Acceptable Use Policy. These terms form an agreement between you and {{legalEntityName}}, operator of {{applicationName}} in {{countryOfOperation}}.`,
      },
      {
        id: 'eligibility-accounts',
        heading: '2. Eligibility, Private Access & Account Security',
        body: `{{applicationName}} is a private video conferencing environment operated for personal and invited use. Account registration may be restricted by the owner (ALLOW_REGISTRATION). Where enabled, the initial registered account receives platform Owner permissions; subsequent accounts receive Member permissions.

- You must provide accurate registration information and maintain the confidentiality of your password, Two-Factor Authentication device, backup codes, and active browser sessions.
- You are responsible for all actions performed through your account, including meetings you host, invitations you issue, and personal Google Drive connections you authorize.
- Notify {{supportEmail}} immediately if you suspect unauthorized access to your account.`,
      },
      {
        id: 'meeting-roles-conduct',
        heading: '3. Meeting Hosts, Participants & Respect for Others',
        body: `Every user and guest must respect the privacy, dignity, and legal rights of all other meeting participants.

- Host & Co-Host Authority: Hosts and promoted co-hosts control meeting access (passcodes, waiting rooms, meeting locks, invite-only policies), participant permissions (muting, video restrictions, screen-sharing permissions, chat controls, recording policy), and removal or blocking of disruptive participants. Host controls are enforced by the backend; neither hosts nor administrators may silently activate another user's microphone or camera.
- Participant & Guest Conduct: Guests joining via link or code must accurately represent their identity, honor meeting passcodes and waiting room rules, and cease participation immediately if removed or if an unauthorized meeting link is encountered.
- No Unauthorized Surveillance: You must never secretly capture, intercept, rebroadcast, or distribute audio, video, screen shares, chat transcripts, or participant images without required notice and consent.`,
      },
      {
        id: 'recording-transcription-duty',
        heading: '4. Recording, Transcription & AI Assistance Responsibilities',
        body: `If you initiate a meeting recording or enable live transcription/AI summaries, you are solely responsible for verifying and satisfying all applicable consent, wiretapping, employment, and data protection laws before and during the recording.

Recordings saved to your personal Google Drive are owned and managed within your Google account. Recordings saved to optional application storage remain subject to your chosen access policy (host only, participants, or invited attendees) and configured retention rules.`,
      },
      {
        id: 'content-ip',
        heading: '5. User Content, Attachments & Intellectual Property',
        body: `You retain ownership of presentations, chat messages, files, whiteboard content, personal notes, and recordings you create or upload. By sharing content inside a meeting, you grant meeting participants permission to view that content within the meeting according to the host's access controls.

You warrant that uploaded attachments (images, PDFs, Office documents, etc.) and shared materials do not infringe third-party copyrights, confidentiality agreements, or laws, and do not contain malware or harmful payloads.

The {{applicationName}} software design, codebase, and branding remain the property of {{legalEntityName}}.`,
      },
      {
        id: 'third-party-availability',
        heading: '6. Third-Party Services & Service Availability',
        body: `Core features depend on external providers including LiveKit Cloud, MongoDB Atlas, Google Drive API, Cloudinary, Brevo, Vercel, Render, and optionally OpenAI or Google Gemini. {{applicationName}} is not liable for outages, rate limits, API deprecations, storage quotas, or service interruptions caused by third-party providers or network failures.

The service is provided on an "as available" and "as is" basis without warranties of uninterrupted availability or error-free performance.`,
      },
      {
        id: 'suspension-liability',
        heading: '7. Account Suspension, Termination & Limitation of Liability',
        body: `The platform Owner reserves the right to deactivate accounts, revoke sessions, remove meetings, or purge unauthorized application-stored files if an account violates these Terms or poses a security risk. You may delete your account at any time in Settings.

To the maximum extent permitted by applicable law in {{governingLaw}}, {{legalEntityName}} shall not be liable for indirect, incidental, consequential, or lost-data damages arising from meeting interruptions, user-initiated recordings, third-party storage failures (including Google Drive disconnects or quota exhaustion), or unauthorized actions of third-party participants. Nothing in these terms excludes liability that cannot lawfully be excluded.`,
      },
      {
        id: 'changes-law-contact',
        heading: '8. Policy Changes, Governing Law & Contact',
        body: `We may update these Terms from time to time by publishing a new version with an updated version number and effective date. Material changes may require re-acceptance on sign-in or in Settings.

Governing Law Placeholder: These Terms are intended to be governed by the laws of {{governingLaw}}. *(Note to Owner: confirm exact governing law and dispute venue with a qualified lawyer prior to public distribution.)*

Questions regarding these Terms should be directed to {{contactEmail}}.`,
      },
    ],
  },
  {
    slug: 'recording-policy',
    title: 'Recording and Consent Policy',
    version: '1.0.0',
    changeNote: 'Initial Recording & Consent Policy matching Google Drive and LiveKit architecture.',
    summary:
      'Details who can record meetings, how recording notices and consent cues work, Google Drive destination ownership, retention, deletion, and strict legal compliance obligations.',
    sections: [
      {
        id: 'who-can-record',
        heading: '1. Who Can Start and Stop Recordings',
        body: `By default, only the primary meeting host can start, pause, resume, or stop a meeting recording. The primary host may explicitly enable the "Allow co-hosts to start recording" setting in Host Controls. Ordinary participants and guests cannot start cloud or client recordings.

Before recording begins, the initiator must select a destination in the Recording Destination dialog: "Save to my Google Drive", "Save to application storage" (shown only if Cloudinary/S3 storage is configured), or "Don't record". Recordings never start silently or fallback secretly to another storage provider.`,
      },
      {
        id: 'notifications-consent-reality',
        heading: '2. Visual Recording Indicators & Consent Disclaimer',
        body: `When a recording enters the active state, {{applicationName}} displays a persistent visual recording indicator and an in-call banner reading: "This meeting is being recorded. By staying in the call, you consent to recording" alongside a "Got it" button that logs the participant's identity acknowledgment on the backend.

IMPORTANT LEGAL NOTICE: {{applicationName}} does NOT guarantee that displaying a visual banner or logging a "Got it" click constitutes legally valid consent under applicable federal, state, or international wiretapping and privacy laws (especially in two-party or all-party consent jurisdictions). The meeting host and recording initiator remain legally responsible for announcing the recording verbally before capture begins, confirming explicit participant consent where required by law, and stopping the recording immediately if any participant objects.`,
      },
      {
        id: 'storage-drive-ownership',
        heading: '3. Storage Destinations & Google Drive Ownership Rules',
        body: `Every recording is permanently tied to a single recording owner (the host or authorized co-host who started it):

- Personal Google Drive Destination: When saved to Google Drive, the video/audio file is uploaded strictly using that owner's encrypted OAuth credentials (under narrow "drive.file" permission) into the folder they selected (defaulting to "Meridian Recordings"). Neither the platform Owner/Admin nor other users receive access to your Google Drive credentials or personal Drive contents.
- Private by Default: Recordings saved to Google Drive remain private unless the owner explicitly shares the file from inside Google Drive. Recordings saved to optional Application Storage (Cloudinary) are stored with authenticated delivery and restricted according to the chosen access policy (host only, participants, or invited attendees).`,
      },
      {
        id: 'retention-deletion-downloads',
        heading: '4. Retention, Downloads, and Deletion',
        body: `- Default Retention: User preferences default to 30 days (configurable from 1 to 365 days). When a recording's expiration date is reached, our background cleanup job attempts to remove the recording record and associated Cloudinary or Drive file.
- Owner Management: Recording owners can view, play, download, rename, retry failed uploads, or delete recordings from the Recordings page (/recordings). Note that deleting a failed/pending recording or metadata record must be distinguished from managing files already stored inside your Google Drive—review our Data Deletion Policy for details.
- Prohibition on Misuse: Users must never capture screen recordings through external tools to circumvent host restrictions, nor distribute recordings of private calls without permission of all featured participants.`,
      },
      {
        id: 'transcription-ai',
        heading: '5. Live Captions, Transcription & AI Summaries',
        body: `Live captions and speech transcripts may be captured during meetings when captions are active. When transcript storage is enabled, segments identify the speaker name, timestamp, and spoken text (default 90-day retention). Optional AI summaries or transcript Q&A may process transcript text via configured AI providers (OpenAI or Google Gemini) or our local extractive summarizer.

Participants should be informed whenever live transcription or AI note-taking is enabled. Do not run AI summarization on sensitive confidential data without participant awareness.`,
      },
    ],
  },
  {
    slug: 'cookie-policy',
    title: 'Cookie Policy',
    version: '1.0.0',
    changeNote: 'Initial Cookie Policy documenting exact essential cookies and browser storage.',
    summary:
      'Provides full transparency into the strictly essential authentication cookies and local browser storage keys used by {{applicationName}}. Zero advertising or analytics trackers are used.',
    sections: [
      {
        id: 'what-cookies-are-used',
        heading: '1. Exact Cookies Used by {{applicationName}}',
        body: `{{applicationName}} uses ONLY strictly essential first-party authentication cookies required for signed-in session security. We do NOT use advertising cookies, behavioral profiling cookies, or third-party analytics cookies (such as Google Analytics or Meta Pixel).

The exact HTTP cookies set by our backend API are:

- meridian_access: HTTP-only JWT access token used to authenticate API requests and Socket.IO connections. Retention: 60 minutes.
- meridian_refresh: HTTP-only session refresh token (mapped to a SHA-256 hash in MongoDB) used to renew expired access tokens cleanly across page reloads without forcing re-login. Retention: up to 30 days (or cleared immediately upon logout, session revocation, or password change).

Both cookies are marked "HttpOnly" (inaccessible to browser JavaScript), with "Secure" and "SameSite=None" over HTTPS/production deployments (or "SameSite=Lax" on local HTTP development).`,
      },
      {
        id: 'browser-local-session-storage',
        heading: '2. Browser Local Storage & Session Storage',
        body: `In addition to HTTP-only cookies, the web interface stores limited functional state in browser storage so cross-origin sessions, theme preferences, and meeting recovery work reliably:

- meridian_access_token & meridian_refresh_token (localStorage): Token fallback allowing authenticated Bearer/header requests when third-party cookie blocking affects separate Vercel frontend and Render backend domains; cleared on sign-out or account deletion.
- meridian_theme & meridian_reduced_motion (localStorage): Remembers your chosen light, dark, or system theme and reduced-motion accessibility setting.
- meridian_media_prefs (localStorage): Remembers preferred microphone/camera/speaker IDs, mute-on-join, mirror video, noise suppression, caption language, and video quality settings.
- Floating PiP layout preferences (localStorage/state): Remembers movable self-video / screen-share preview corner position during your sessions.
- meridian_meeting_token_<meetingCode> (sessionStorage): Holds your short-lived (12-hour) room-scoped meeting token for seamless reconnection during an active call and clears automatically when the browser tab/session closes.`,
      },
      {
        id: 'managing-disabling',
        heading: '3. Managing Cookies & Impact of Disabling Them',
        body: `Because {{applicationName}} sets no optional marketing or analytics cookies, there is no tracking banner or advertising toggle to manage. You can block, inspect, or clear cookies and site data anytime through your browser's privacy settings.

Impact of Blocking Essential Cookies or Storage: Disabling essential cookies and local/session storage will prevent account sign-in persistence across refreshes, break automatic token refresh, reset your theme and audio/video defaults, and prevent guest or host room recovery after network drops.`,
      },
      {
        id: 'third-party-contexts',
        heading: '4. Third-Party Embeds & Fonts',
        body: `Our HTML document loads web font stylesheets from Google Fonts (fonts.googleapis.com / fonts.gstatic.com). When you explicitly initiate Google Drive OAuth, Google sets its own cookies on accounts.google.com under Google's own privacy and cookie policies. Similarly, LiveKit WebRTC connections communicate with LiveKit Cloud servers for media transport.`,
      },
    ],
  },
  {
    slug: 'data-deletion',
    title: 'Data Deletion and Account Removal Policy',
    version: '1.0.0',
    changeNote: 'Initial Data Deletion Policy aligned with Settings account deletion workflow.',
    summary:
      'Explains how users can delete their account, disconnect Google Drive, remove meeting history and recordings, and understand what happens to personal Google Drive files vs. retained security records.',
    sections: [
      {
        id: 'how-to-delete-account',
        heading: '1. Deleting Your Account in Personal Settings',
        body: `Signed-in users can permanently delete their account at any time without contacting support:

1. Open Personal Settings (/settings?tab=legal or Account section).
2. Scroll to "Delete account & personal data".
3. Review the summary of data removed vs. Google Drive ownership rules.
4. Enter your current password, type DELETE to confirm, and submit.

You may also submit manual privacy or deletion assistance requests to {{privacyEmail}}.`,
      },
      {
        id: 'what-gets-deleted',
        heading: '2. Data Removed or Anonymized Immediately on Account Deletion',
        body: `When you confirm account deletion, our backend executes the following cleanup:

- Account Identity Scrubbed: Your account is permanently deactivated, your email is replaced with an anonymized tombstone ("deleted_<id>@deleted.local"), your display name becomes "Deleted User", your avatar URL is removed, and your 2FA secrets, backup codes, and password reset tokens are wiped.
- Active Sessions Terminated: All active session records are deleted and authentication cookies are cleared.
- Google Drive Disconnected & Tokens Wiped: Your encrypted Google OAuth refresh and access tokens are revoked with Google (best-effort) and permanently deleted from UserGoogleDriveConnection.
- Personal Artifacts Deleted: Your notification inbox records, private personal meeting notes, custom meeting templates, and upcoming scheduled meetings you host are deleted/cancelled.
- Uploaded Files & App-Storage Recordings Deleted: Chat attachment records and recordings owned by you stored on Cloudinary (app_storage) are deleted from both MongoDB and Cloudinary.`,
      },
      {
        id: 'google-drive-vs-app-metadata',
        heading: '3. Distinction: Application Metadata vs. Your Personal Google Drive Files',
        body: `CRITICAL DISTINCTION FOR GOOGLE DRIVE RECORDINGS:

- When you delete a recording record inside {{applicationName}} (on /recordings) while Google Drive is connected, the app deletes its MongoDB metadata AND calls Google Drive to delete that specific file created by our app (provided Drive authorization is still active).
- However, if you **disconnect Google Drive** or **delete your account**, we revoke and delete your OAuth tokens first and remove the recording metadata record from {{applicationName}}, while leaving any video files already saved inside your personal Google Drive untouched inside your Google account.
- You retain direct ownership and control of any recordings already uploaded to your Google Drive—open drive.google.com anytime to view, download, move, or permanently delete those files directly in Google Drive. You can also revoke our app anytime from your Google Account Security settings (myaccount.google.com/permissions).`,
      },
      {
        id: 'meeting-history-other-data',
        heading: '4. Deleting Meeting History, Notes, and Retained Records',
        body: `- Meeting History: Hosts can archive or permanently delete meetings they hosted from the History page (/history) (which purges participants, chat messages, polls, Q&A, breakouts, and transcripts for that meeting). Non-host participants can archive meetings from their personal History view without deleting another host's meeting.
- Shared Collaboration & Audit Retention: Messages sent in shared meetings hosted by other users may remain visible in that host's meeting record attributed safely rather than breaking other participants' records. Additionally, security and legal integrity records—specifically AdminAuditLog entries and PolicyAcceptance audit timestamps/versions—may be retained as permitted by law to demonstrate compliance and security accountability.
- Third-Party Backups: Automated infrastructure backups (such as MongoDB Atlas snapshots or Brevo SMTP delivery logs) age out according to those providers' backup rotation schedules and cannot be individually rewritten on demand.`,
      },
    ],
  },
  {
    slug: 'acceptable-use',
    title: 'Acceptable Use Policy',
    version: '1.0.0',
    changeNote: 'Initial Acceptable Use Policy.',
    summary:
      'Defines prohibited conduct, security boundaries, anti-abuse rules, and the fair moderation and enforcement process on {{applicationName}}.',
    sections: [
      {
        id: 'prohibited-activities',
        heading: '1. Prohibited Conduct and Activities',
        body: `All registered users, invited attendees, and guests agree never to use {{applicationName}} to engage in:

- Harassment, Hate, or Abuse: Threatening, stalking, harassing, intimidating, or transmitting abusive or non-consensual explicit content to meeting participants.
- Unauthorized Access & Security Bypassing: Attempting to guess meeting codes or passcodes, bypass waiting rooms, rejoin meetings after being blocked by a host, spoof identities or JWT tokens, or probe backend/LiveKit endpoints.
- Impersonation: Misrepresenting yourself as a meeting host, co-host, application Owner, or another individual during pre-join, chat, polls, or calls.
- Malicious Files & Spam: Uploading viruses, malware, phishing links, executable payloads, or unsolicited bulk messages through chat attachments, whiteboard, or scheduling invitations.
- Unauthorized Recording or Distribution: Secretly recording calls, bypassing recording disclosures, or sharing private recordings, transcripts, notes, or participant likenesses without required authorization.
- Illegal Activities: Using video rooms, file sharing, or messaging for any activity violating local, national, or international law.
- Resource & Infrastructure Abuse: Automated scraping, denial-of-service floods, cryptomining, abusive storage uploads, or excessive automated transactional emails through Brevo.`,
      },
      {
        id: 'in-meeting-enforcement',
        heading: '2. In-Meeting Host Controls & Moderation',
        body: `Meeting hosts and co-hosts have direct real-time tools to enforce appropriate conduct during calls, including muting disruptive participants, restricting camera/screen-sharing/chat/reaction permissions, locking the room against new entrants, and removing or permanently blocking abusive participants from rejoining that meeting.`,
      },
      {
        id: 'owner-enforcement-process',
        heading: '3. Platform Owner Enforcement & Fair Review Process',
        body: `Because {{applicationName}} is a private platform, serious violations reported to {{supportEmail}} or detected through security audit logs may result in:

1. Notice & Remediation: Where safe and minor, warning the user and requesting removal of offending content or practices.
2. Temporary Restrictions or Deactivation: Revoking active sessions, deactivating accounts, or removing abusive meetings/files (recorded in AdminAuditLog by the Owner).
3. Opportunity to Appeal: If your account is deactivated or restricted and you believe it occurred in error, contact {{supportEmail}} within a reasonable timeframe with your account email and explanation for Owner review. Serious threats, illegal conduct, or active security attacks may result in immediate permanent termination without prior notice.`,
      },
    ],
  },
  {
    slug: 'contact',
    title: 'Contact and Legal Information',
    version: '1.0.0',
    changeNote: 'Initial Contact & Legal Metadata page.',
    summary:
      'Displays the official operator, privacy, support, jurisdiction, and publication metadata configured for {{applicationName}}.',
    sections: [
      {
        id: 'operator-details',
        heading: '1. Operator & Legal Entity Details',
        body: `Use the information below to reach the owner/operator of this {{applicationName}} deployment:

- Application Name: {{applicationName}}
- Owner / Legal Entity Name: {{legalEntityName}}
- Country / Territory of Operation: {{countryOfOperation}}
- Governing Law Reference: {{governingLaw}}`,
      },
      {
        id: 'contact-channels',
        heading: '2. Contact Channels',
        body: `- General Legal & Operator Inquiries: {{contactEmail}}
- Privacy, Data Access & Deletion Requests: {{privacyEmail}}
- Technical Support & Abuse Reports: {{supportEmail}}`,
      },
      {
        id: 'publication-readiness-notice',
        heading: '3. Pre-Publication Notice for the Platform Owner',
        body: `Any bracketed placeholder values above (such as [OWNER_OR_LEGAL_ENTITY_NAME] or [CONTACT_EMAIL@EXAMPLE.COM]) indicate operator details that have not yet been configured in the Owner Admin Panel (/admin → Legal & Compliance).

Policy Version Effective Date: {{effectiveDate}} · Last Updated: {{lastUpdatedDate}}. Before exposing this deployment beyond personal testing or invited friends, the owner should populate all contact/entity fields in Admin Settings and seek qualified legal advice appropriate to {{countryOfOperation}}.`,
      },
    ],
  },
];
