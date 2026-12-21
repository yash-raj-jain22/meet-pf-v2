# Meridian — Private Video Conferencing

A private, Google Meet-inspired video conferencing platform built with JavaScript across React, Vite, Tailwind CSS v4, shadcn/ui, Express, MongoDB Atlas, Socket.IO, LiveKit Cloud, Cloudinary, and Brevo.

## Architecture & Docs
- [Architecture Specification](./docs/ARCHITECTURE.md)
- [Design System](./docs/DESIGN_SYSTEM.md)

## Quick Local Development

### 1. Configure Environment Variables
```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```
Populate `MONGODB_URI`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `BREVO_SMTP_*` / `BREVO_SENDER_EMAIL` (and optional `GMAIL_SMTP_*` / `GMAIL_OAUTH_*`), `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URI` / `GOOGLE_TOKEN_ENCRYPTION_KEY` (plus optional `ONEDRIVE_*` / `DROPBOX_*` user storage OAuth), `CLOUDINARY_*` (avatars & chat attachments), and optional `GROQ_API_KEY` / `GEMINI_API_KEY`.

### Personal Cloud Storage & OAuth Setup (Drive, OneDrive, Dropbox)
1. **Google Drive:** Create an OAuth 2.0 **Web application** client in Google Cloud Console, enable the Google Drive API, and add `http://localhost:5000/api/v1/integrations/google-drive/callback` (production: `https://<api-domain>/api/v1/integrations/google-drive/callback`). Uses narrow `drive.file` + `userinfo.email` scopes; each user owns their encrypted refresh token (`GOOGLE_TOKEN_ENCRYPTION_KEY`, AES-256-GCM).
2. **OneDrive & Dropbox (Optional):** Configure OAuth client credentials in `.env` or inside **Admin Panel → Storage & Retention** (`https://<api-domain>/api/v1/integrations/storage/onedrive/callback` and `.../dropbox/callback`).
3. **Email Providers (Brevo & Gmail SMTP):** Configure Brevo REST API v3 (`BREVO_API_KEY` / `xkeysib-...`, recommended on Render where port `587` SMTP may time out) or SMTP Relay (`BREVO_SMTP_*`), and/or Gmail OAuth 2.0 (`https://<api-domain>/api/v1/admin/email/gmail/callback`), sender identity, templates, automations, and announcements in **Admin Panel → Email & Automation**.
4. **Cloudinary Avatars:** Signed uploads target `meridian/avatars` with `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`.

### 2. Install & Run
```bash
npm --prefix backend install
npm --prefix frontend install

# Terminal 1: Backend API + Socket.IO + Embedded Worker
npm run dev:backend

# Terminal 2: Frontend Vite Dev Server
npm run dev:frontend
```

### 3. Run Tests
```bash
npm run test:backend
npm run build:frontend
```

## Production Deployment
- **Frontend (Vercel):** Root directory `frontend`, SPA rewrite via `frontend/vercel.json`, set `VITE_API_URL` and `VITE_SOCKET_URL` to your Render API domain.
- **Backend + Separate Worker (Render):** Use `render.yaml` (`meridian-backend` web service + `meridian-worker` background worker running `npm run worker` with `RUN_EMBEDDED_WORKER=false` on the web service).
  - **Shared Encryption Keys:** Both `meridian-backend` and `meridian-worker` MUST receive the exact same `GOOGLE_TOKEN_ENCRYPTION_KEY` (and `TOTP_ENCRYPTION_KEY`) so background Drive uploads can decrypt OAuth refresh tokens stored by the web service.
  - **Server-side Egress Recordings:** Configure `EGRESS_S3_BUCKET`, `EGRESS_S3_REGION`, `EGRESS_S3_ACCESS_KEY`, `EGRESS_S3_SECRET_KEY` (and optional `EGRESS_S3_ENDPOINT`) plus LiveKit Cloud Webhook URL pointing to `https://<api-domain>/api/v1/webhooks/livekit`. LiveKit writes completed recordings to durable S3 intermediate storage before `meridian-worker` streams them to each user's Google Drive, ensuring recordings never rely on Render's ephemeral disk or the host keeping a browser tab open.
- **Cloudinary Note:** Enable *"Allow delivery of PDF and ZIP files"* in Cloudinary Console → Settings → Security if sharing PDFs on free plans.
