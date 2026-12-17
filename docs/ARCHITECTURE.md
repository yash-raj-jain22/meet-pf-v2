# Meridian — Private Video Conferencing Architecture Specification

> **Workspace Inspection Result:** `E:\code\js - web\projects\ai\meet pf v2` was inspected prior to implementation and confirmed completely empty (`0` files).
> **Product Identity:** **Meridian** — a calm, intuitive, private video conferencing platform modeled on Google Meet's simplicity outside meetings and clarity + depth inside meetings.

---

## 1. System Architecture Overview

Meridian follows a **modular monolith backend** paired with a **reactive SPA frontend**, designed for zero-Redis horizontal clarity and clean separation of concerns:

```
┌───────────────────────────────────────────────────────────────────────────┐
│                         Frontend (Vercel / Vite SPA)                      │
│  React 19 (JS) · Tailwind CSS v4 · shadcn/ui · Redux Toolkit · TanStack Q │
│  Socket.IO Client · LiveKit Client SDK · @livekit/track-processors        │
└───────────┬───────────────────────────────┬───────────────────────────────┘
            │ HTTPS REST + Cookies          │ WSS (Socket.IO)
            ▼                               ▼
┌───────────────────────────────────────────────────────────────────────────┐
│                   Backend API & Real-Time Server (Render)                 │
│  Node.js · Express (JS) · Socket.IO · Mongoose · JWT (HTTP-only cookies)  │
│  Modules: auth, users, meetings, participants, scheduling, invitations,   │
│           chat, polls, qa, recordings, transcripts, notifications, files, │
│           breakoutRooms                                                   │
└─────┬─────────────────────┬──────────────────────┬────────────────────────┘
      │ Mongoose            │ Server SDK           │ Signed Auth / REST
      ▼                     ▼                      ▼
┌──────────────┐   ┌──────────────────┐   ┌─────────────────────────────────┐
│ MongoDB Atlas│   │  LiveKit Cloud   │   │  Cloudinary / Brevo / AI APIs   │
│  (Primary DB │   │  SFU + Egress    │   │  Authenticated media, email,    │
│  & Job Queue)│   │                  │   │  async summary w/ local fallback│
└──────▲───────┘   └──────────────────┘   └─────────────────────────────────┘
       │ Poll / Atomic Lease (`BackgroundJob`)
┌──────┴────────────────────────────────────────────────────────────────────┐
│               Background Worker Process (Separate Render Worker)          │
│  Reminders · Email delivery · Recording post-processing · AI Summaries    │
│  Transcript compilation · Retention cleanup                               │
└───────────────────────────────────────────────────────────────────────────┘
```

### Major Architectural Trade-Offs & Decisions
1. **No Redis / Single-Broker Socket.IO State Integrity:**
   - All durable room state (chat sequence numbers, polls, Q&A, raised hands, participant roles/permissions, whiteboard strokes, waiting room queue, breakout assignments, recording state) is persisted atomically in **MongoDB** before/during Socket.IO fan-out.
   - Reconnecting clients synchronize cleanly via a deterministic state snapshot endpoint + monotonic `seq` numbers rather than relying on fragile in-memory state.
2. **LiveKit Egress vs. Cloudinary Recording Storage:**
   - **Verified SDK Constraint:** LiveKit `EgressClient.startRoomCompositeEgress` pushes `.mp4` / audio files only to S3-compatible / GCS / Azure object storage, not directly to Cloudinary.
   - **Solution:** Support **LiveKit Cloud Egress -> S3-compatible bucket** (with webhook ingestion + Cloudinary transfer/private signing when within limits, or S3 signed URL delivery for multi-GB files) **AND** an explicit **Host Client-Side Compositor (`MediaRecorder`) -> Direct Signed Chunked Upload to Cloudinary (`type: 'authenticated'`)** fallback when S3 Egress credentials are absent. Large recording payloads never route through Express request bodies.
3. **Live Captions & Transcription:**
   - **Verified SDK Constraint:** `RoomEvent.TranscriptionReceived` is deprecated in newer `livekit-client` (`2.26.x`); server-side transcription requires an external LiveKit Agent worker.
   - **Solution:** Use browser **Web Speech API (`SpeechRecognition`)** where supported to capture local speaker captions in real time, broadcast via **LiveKit Data / Text Stream + Socket.IO** to all participants (so unsupported browsers still receive everyone else's captions), and persist finalized segments to MongoDB `Transcript` with explicit consent disclosure.
4. **JavaScript + shadcn/ui + Tailwind v4:**
   - Strictly JavaScript/JSX across frontend and backend (`components.json` configured with `"tsx": false`, `jsconfig.json` path aliases `@/*`).

---

## 2. Database Models (MongoDB + Mongoose)

All schemas enforce strict validation, composite indexes, optimistic timestamps, and TTL cleanup where appropriate:

1. **`User`**: `email` (unique, lowercase), `passwordHash`, `name`, `avatarUrl`, `personalMeetingCode` (unique), `preferences` (`audio`, `video`, `meeting`, `recording`, `appearance`), `twoFactor` (`enabled`, `secretEncrypted`, `backupCodesHash`), `role` (`owner` | `member`), `isActive`, `lastLoginAt`.
2. **`Session`**: `userId` (idx), `refreshTokenHash` (unique), `userAgent`, `ipAddress`, `deviceLabel`, `lastUsedAt`, `expiresAt` (**TTL index**).
3. **`Meeting`**: `meetingCode` (unique, `abc-defg-hij` format), `title`, `description`, `hostId`, `coHostIds[]`, `type` (`instant` | `scheduled` | `personal`), `status` (`scheduled` | `waiting` | `live` | `ended` | `cancelled`), `livekitRoomName` (unique), `scheduledMeetingId`, `passcodeHash`, `hasPasscode`, `accessPolicy` (`open` | `authenticated_only` | `invite_only`), `waitingRoomEnabled`, `joinBeforeHost`, `isLocked`, `audioPolicy` (`muteOnEntry`, `allowSelfUnmute`, `allowedSpeakerIds[]`), `videoPolicy` (`allowVideo`, `defaultVideoOn`), `screenSharePolicy` (`everyone` | `host_only` | `selected` | `approval_required`, `allowedSharerIds[]`), `chatPolicy` (`enabled`, `allowPrivate`, `allowAttachments`, `announcementsOnly`), `reactionsEnabled`, `qaEnabled`, `qaModerationEnabled`, `recordingState` (`idle` | `recording` | `paused` | `processing`), `activeScreenSharerParticipantId`, `whiteboardSnapshot` (elements array + version), `blockedIdentifiers[]` (`userId` or `guestKey`), `startedAt`, `endedAt`, `expiresAt`.
4. **`MeetingParticipant`**: `meetingId` (idx), `participantIdentity` (unique per meeting), `userId` (nullable for guests), `guestKey` (nullable), `displayName`, `avatarColor`, `role` (`host` | `cohost` | `participant` | `guest`), `status` (`waiting` | `admitted` | `rejected` | `left` | `removed` | `blocked`), `isMuted`, `isCameraOff`, `isHandRaised`, `handRaisedAt`, `isScreenSharing`, `canSpeak`, `canShareVideo`, `canShareScreen`, `connectionQuality`, `activeBreakoutRoomId`, `joinedAt`, `leftAt`, `totalDurationSec`.
5. **`MeetingInvitation`**: `meetingId`, `scheduledMeetingId`, `email`, `inviteeUserId`, `tokenHash`, `status` (`pending` | `accepted` | `declined` | `expired`), `sentAt`, `reminderSentAt`, `expiresAt` (**TTL index**).
6. **`ScheduledMeeting`**: `hostId`, `title`, `description`, `startTime`, `endTime`, `durationMinutes`, `timezone`, `recurrence` (`frequency`: `none`|`daily`|`weekly`|`monthly`|`custom`, `interval`, `daysOfWeek[]`, `endDate`, `occurrences`), `invitees[]` (`email`, `name`), `settings` (passcode, waitingRoom, accessPolicy, muteOnEntry, defaultVideoOn, screenSharePolicy, joinBeforeHost), `status` (`upcoming` | `completed` | `cancelled`), `nextOccurrenceAt`, `meetingCode`.
7. **`ChatMessage`**: `meetingId` (compound idx w/ `seq`), `seq` (atomic counter), `clientMessageId` (unique per sender/meeting for deduplication), `senderIdentity`, `senderUserId`, `senderName`, `scope` (`public` | `private` | `announcement`), `recipientIdentity`, `content`, `attachments[]` (`fileId`, `url`, `name`, `mimeType`, `size`, `resourceType`), `createdAt`.
8. **`Poll` & `PollResponse`**:
   - `Poll`: `meetingId`, `createdByIdentity`, `question`, `type` (`single` | `multiple`), `options[]` (`id`, `label`), `isAnonymous`, `showResultsMode` (`live` | `after_close`), `status` (`draft` | `live` | `paused` | `closed`), `durationSec`, `closesAt`, `totalVotes`.
   - `PollResponse`: `pollId`, `meetingId`, `voterIdentity`, `selectedOptionIds[]` (unique compound index `pollId + voterIdentity`).
9. **`Question` (Q&A)**: `meetingId`, `authorIdentity`, `authorName`, `text`, `status` (`pending` | `approved` | `answered` | `deleted`), `upvoterIdentities[]`, `upvoteCount`, `answerText`, `answeredByName`, `answeredAt`.
10. **`Recording`**: `meetingId`, `startedByUserId`, `mode` (`video` | `audio_only`), `source` (`livekit_egress` | `client_capture`), `egressId`, `status` (`recording` | `paused` | `processing` | `ready` | `failed`), `cloudinaryPublicId`, `resourceType`, `deliveryType` (`authenticated`), `s3Key`, `durationSec`, `sizeBytes`, `format`, `accessPolicy` (`host_only` | `participants` | `invited`), `consentAcknowledgedBy[]`, `retentionDays`, `expiresAt` (**TTL/cleanup**), `errorMessage`.
11. **`Transcript`**: `meetingId` (unique), `language`, `segments[]` (`id`, `speakerIdentity`, `speakerName`, `text`, `timestampMs`, `relativeSec`, `confidence`, `isFinal`), `aiSummary` (`status`: `none`|`queued`|`processing`|`ready`|`failed`, `provider`, `overview`, `keyPoints[]`, `decisions[]`, `actionItems[]`, `keyTimestamps[]`, `generatedAt`), `retentionDays`, `expiresAt`.
12. **`Notification`**: `userId` (idx), `type` (`meeting_invite` | `meeting_reminder` | `recording_ready` | `summary_ready` | `system`), `title`, `body`, `link`, `readAt`, `createdAt`, `expiresAt` (**TTL index**).
13. **`UploadedFile`**: `ownerUserId`, `meetingId`, `cloudinaryPublicId`, `resourceType`, `deliveryType`, `originalName`, `mimeType`, `sizeBytes`, `createdAt`.
14. **`BreakoutRoom`**: `meetingId`, `name`, `livekitRoomName`, `assignedIdentities[]`, `status` (`open` | `closed`), `durationSec`, `closesAt`, `allowSelfSelect`.
15. **`MeetingAuditEvent`**: `meetingId` (idx), `actorIdentity`, `actorName`, `action`, `targetIdentity`, `metadata`, `createdAt`.
16. **`BackgroundJob`**: `type` (`send_email` | `meeting_reminder` | `process_recording` | `generate_ai_summary` | `cleanup_expired`), `idempotencyKey` (unique sparse), `payload`, `status` (`pending` | `processing` | `completed` | `failed`), `attempts`, `maxAttempts`, `runAt`, `lockedAt`, `lockedBy`, `leaseExpiresAt`, `lastError`, `completedAt`.

---

## 3. REST API Contracts (`/api/v1`)

| Domain | Endpoints |
| :--- | :--- |
| **Health** | `GET /health` (DB, LiveKit config, worker status) |
| **Auth** | `POST /auth/register` · `POST /auth/login` · `POST /auth/2fa/verify-login` · `POST /auth/logout` · `POST /auth/refresh` · `GET /auth/me` · `POST /auth/2fa/setup` · `POST /auth/2fa/enable` · `POST /auth/2fa/disable` · `PATCH /auth/password` · `GET /auth/sessions` · `DELETE /auth/sessions/:sessionId` |
| **Users / Settings** | `PATCH /users/profile` · `PATCH /users/preferences` · `GET /users/notifications` · `PATCH /users/notifications/:id/read` |
| **Meetings** | `POST /meetings` (instant/personal) · `GET /meetings/lookup/:code` (public safe metadata + access requirements) · `GET /meetings/:code` (full authorized detail) · `POST /meetings/:code/join` (validates passcode/lock/block/waiting room, returns participant credential + LiveKit token if admitted or waiting ticket) · `POST /meetings/:code/leave` · `POST /meetings/:code/end` · `PATCH /meetings/:code/controls` (host/cohost policy updates) · `GET /meetings/:code/state` (authoritative recovery snapshot) · `GET /meetings/history` · `GET /meetings/:code/audit` |
| **Participants / Host** | `GET /meetings/:code/participants` · `POST /meetings/:code/waiting-room/admit` · `POST /meetings/:code/waiting-room/reject` · `POST /meetings/:code/participants/:identity/mute` · `POST /meetings/:code/participants/mute-all` · `PATCH /meetings/:code/participants/:identity/permissions` · `POST /meetings/:code/participants/:identity/role` · `POST /meetings/:code/participants/:identity/remove` · `POST /meetings/:code/transfer-host` |
| **Scheduling** | `POST /scheduling` · `GET /scheduling/upcoming` · `GET /scheduling/:id` · `PATCH /scheduling/:id` · `DELETE /scheduling/:id` (cancel) · `POST /scheduling/:id/remind` |
| **Chat & Files** | `GET /meetings/:code/chat` · `POST /meetings/:code/chat` (REST fallback / retry) · `POST /files/sign-upload` (returns Cloudinary signed direct upload params) · `POST /files/confirm` · `GET /files/:id/url` (signed private download URL) |
| **Activities** | `GET/POST /meetings/:code/polls` · `POST /meetings/:code/polls/:pollId/vote` · `PATCH /meetings/:code/polls/:pollId` · `GET/POST /meetings/:code/qa` · `POST /meetings/:code/qa/:qid/upvote` · `PATCH /meetings/:code/qa/:qid` · `DELETE /meetings/:code/qa/:qid` · `GET/POST /meetings/:code/breakouts` · `PATCH /meetings/:code/breakouts/assign` · `POST /meetings/:code/breakouts/close` · `POST /meetings/:code/breakouts/token` |
| **Recordings, Transcript & AI** | `POST /meetings/:code/recordings/start` · `POST /meetings/:code/recordings/pause` · `POST /meetings/:code/recordings/resume` · `POST /meetings/:code/recordings/stop` · `POST /meetings/:code/recordings/client-complete` · `GET /meetings/:code/recordings` · `GET /recordings/:id/download` · `GET /meetings/:code/transcript` · `GET /meetings/:code/transcript/export` · `POST /meetings/:code/ai/summary` · `POST /meetings/:code/ai/ask` · `POST /webhooks/livekit` |

---

## 4. Socket.IO Event Architecture

Authenticated via JWT access cookie OR signed meeting-session guest JWT in `socket.handshake.auth.token` / cookie header. Every mutating event uses callback acknowledgements `{ ok, data, error }`.

- **Connection & Presence:** `meeting:join_room`, `meeting:sync_state`, `participant:joined`, `participant:left`, `participant:updated`, `participant:waiting_added`, `participant:admitted`, `participant:rejected`, `participant:removed`, `meeting:ended`
- **Host Controls & Moderation:** `host:mute_all`, `host:mute_participant`, `host:update_controls`, `host:update_permissions`, `host:screen_share_request`, `host:screen_share_decision`
- **Chat:** `chat:send` (ack + `clientMessageId` dedupe + atomic `seq`), `chat:message`
- **Reactions & Hands:** `reaction:send`, `reaction:burst`, `hand:toggle`, `hand:queue_updated`
- **Polls & Q&A:** `poll:created`, `poll:updated`, `poll:voted`, `qa:submitted`, `qa:updated`, `qa:deleted`
- **Whiteboard:** `whiteboard:op` (draw/shape/text/erase/undo/clear with monotonic version), `whiteboard:sync`
- **Breakout Rooms:** `breakouts:updated`, `breakouts:broadcast`, `breakouts:assigned`, `breakouts:closed`
- **Captions & Recording:** `caption:segment`, `recording:status_changed`

---

## 5. LiveKit Integration & Media Architecture

- **Server SDK (`livekit-server-sdk`)**:
  - `RoomServiceClient`: creates rooms cleanly (`createRoom`), enforces mute (`mutePublishedTrack`), modifies participant permissions dynamically (`updateParticipant` for `canPublish`, `canPublishSources`), removes kicked participants (`removeParticipant`), terminates room on host End Meeting (`deleteRoom`).
  - `AccessToken`: short-lived (15 min refreshable or session-scoped) JWT grants (`roomJoin`, `room`, `canPublish`, `canPublishSources`, `canSubscribe`, `canPublishData`), scoped explicitly to main room or assigned breakout room.
  - `EgressClient`: optional `startRoomCompositeEgress` / `stopEgress` when S3 storage is configured.
- **Client SDK (`livekit-client` + `@livekit/track-processors`)**:
  - `Room` configured with `adaptiveStream: true`, `dynacast: true`, `stopLocalTrackOnUnpublish: true`.
  - **Real Video Quality Menu:**
    - `auto`: standard 720p simulcast + adaptiveStream enabled.
    - `low`: publishes `320x180 @ 15fps`, `150kbps` max; caps remote tracks `VideoQuality.LOW`.
    - `standard`: publishes `640x360 @ 24fps`, `450kbps` max; caps remote tracks `VideoQuality.MEDIUM`.
    - `hd`: publishes `1280x720 @ 30fps`, `1.5Mbps` max; allows `VideoQuality.HIGH`.
    - `full_hd`: publishes `1920x1080 @ 30fps`, `3.0Mbps` max; allows `VideoQuality.HIGH`.
    - Plus **Optimization Preference**: `prefer_quality` (`maintain-resolution`), `prefer_stability` (`maintain-framerate`), `adaptive` (`balanced`), and **Bandwidth Saver Mode** (disables HD incoming subscriptions, pauses hidden remote video).
    - **Diagnostics**: queries `RTCPeerConnection.getStats()` periodically to display actual encoded width/height, FPS, RTT, packet loss, and warns clearly when hardware/network throttles requested quality.
  - **Audio Processing**: toggles `noiseSuppression`, `echoCancellation`, `autoGainControl`, and **Original Sound Mode** via `localAudioTrack.restartTrack(constraints)`, plus client-side **Push-to-Talk** (Spacebar hold when muted).

---

## 6. Meeting Lifecycle & Auth/Guest Flow

1. **Private Owner/Member Auth:**
   - First-time bootstrap or private registration (gated by `ALLOW_REGISTRATION=true` or invite token), bcrypt password hashing, optional TOTP 2FA, dual-token JWT (short 15m Access JWT + rotating 30d Refresh JWT stored in `HttpOnly; SameSite=Lax; Secure` cookies).
2. **Meeting Lifecycle:**
   - `POST /meetings` creates meeting with cryptographic 10-char code (`xxx-xxxx-xxx`).
   - Invitee / Guest clicks `/join/:code` -> `GET /meetings/lookup/:code` checks existence, expiration, lock state, whether passcode or auth is required.
   - Pre-join screen validates devices/permissions and calls `POST /meetings/:code/join`.
   - Backend checks blocklist, lock, passcode, access policy, and waiting room:
     - **If Waiting Room active (and user is not host/cohost):** issues a `waiting` participant record + signed `meetingSessionToken` (cannot access LiveKit token yet) -> joins Socket.IO waiting room channel -> waits for `participant:admitted` event (which triggers token fetch) or `participant:rejected`.
     - **If Admitted / Direct Join:** creates/updates `MeetingParticipant` as `admitted`, generates scoped LiveKit `AccessToken` + `meetingSessionToken`, sets meeting `status: 'live'` if needed.
   - Host clicking **End Meeting for Everyone** terminates Socket.IO room (`meeting:ended`), deletes LiveKit room (`deleteRoom`), compiles final transcript/summary queue job, and stops active recordings.

---

## 7. Frontend Routes & UI Component Architecture

### Routes (`React Router`)
- `/login` — Private sign-in (+ TOTP 2FA verification step)
- `/register` — Account setup / private invite registration
- `/` — Simple Google Meet-inspired Home Dashboard (instant meeting, join by code/link, upcoming & recent meetings)
- `/schedule` — Schedule & manage recurring meetings
- `/history` — Past meetings archive with search
- `/meetings/:code/summary` — Post-meeting view (recording playback, searchable transcript, AI summary, Q&A/poll exports)
- `/settings` — Personal audio, video, meeting, recording, appearance & security settings
- `/join/:code` — Pre-Join Experience (device preview, background blur, tests, passcode/display name)
- `/meet/:code` — Full Live Meeting Studio

### Meeting UI Component Tree
```
MeetingPage (/meet/:code)
├── MeetingHeader (meeting title, code copy, recording badge, lock badge, timer, connection)
├── StageLayoutManager
│   ├── SpotlightStage (Active speaker or pinned view + responsive filmstrip)
│   ├── GalleryGrid (Dynamic 1..N grid preserving 16:9 aspect)
│   ├── PresentationStage (Screen share + AnnotationCanvas + collapsible side strip)
│   └── ParticipantTile (VideoRenderer, AudioWaveRing, StatusBadges, QualityBars, HoverMenu)
├── LiveCaptionsBar (Accessible floating subtitle overlay)
├── ReactionFloatingLayer (Animated reaction bursts)
├── SidePanelDrawer (Responsive slide-over on desktop / bottom sheet on mobile)
│   ├── ParticipantsPanel (Waiting room queue, participant list, host actions)
│   ├── ChatPanel (Public/Private/Announcement messages, attachments, retry)
│   ├── ActivitiesPanel (Polls, Q&A, Whiteboard, Breakout Rooms)
│   ├── HostControlsPanel (Security, Audio/Video policy, Screen share, Recording)
│   └── MeetingDetailsPanel (Join link, passcode, dial/share info, audit log)
└── MeetingToolbar (Google Meet bottom bar + responsive overflow menu)
    ├── AudioControlCluster (Mute/Unmute, device & noise/PTT quick popover)
    ├── VideoControlCluster (Cam toggle, Quality & Blur/Camera quick popover)
    ├── CaptionsToggle · RaiseHand · ReactionsPicker · PresentNow · MoreMenu
    └── PanelToggles (Info, People, Chat, Activities, Host) · LeaveOrEndModal
```

---

## 8. Infrastructure Requirements & Identified Risks

| Requirement / Risk | Details & Mitigation |
| :--- | :--- |
| **MongoDB Atlas (Required)** | No local `mongod` is installed on this host. Production uses MongoDB Atlas; backend handles graceful startup errors if `MONGODB_URI` is missing, and automated integration tests can use `mongodb-memory-server` or a dedicated test Atlas URI. |
| **LiveKit Cloud (Required for live WebRTC)** | Requires `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`. Without LiveKit credentials, token minting returns clear configuration error (`503 SERVICE_UNAVAILABLE` with actionable message) instead of crashing. |
| **Recording Storage (LiveKit Egress vs Cloudinary)** | LiveKit Cloud Egress requires S3-compatible storage (`S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_REGION`). When absent, host client-side recording uploads directly to Cloudinary `type: 'authenticated'` via signed chunked upload. Free Cloudinary plans require enabling *"Allow delivery of PDF and ZIP files"* in Cloudinary Security Settings for PDF attachments. |
| **Cross-Origin Cookies (Vercel + Render)** | Frontend on Vercel and Backend on Render sit on different domains -> cookies MUST use `SameSite=None; Secure` in production (`NODE_ENV=production` + HTTPS) with explicit `CORS_ORIGIN` whitelist. |
| **Browser Feature Gaps** | `setSinkId` (speaker output), Web Speech API captions, and `@livekit/track-processors` background blur vary by browser (Chrome/Edge vs Safari/Firefox). Every unsupported capability is detected at runtime and clearly communicated in UI without dead buttons. |
| **AI & Email External Outages** | Brevo SMTP email and OpenAI/Gemini AI summaries run asynchronously via `BackgroundJob` with exponential backoff and never block real-time meetings. AI summarization falls back to a deterministic local extractive summarizer if external APIs are unconfigured or rate-limited. |
