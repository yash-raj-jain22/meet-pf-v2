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
Populate `MONGODB_URI`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `BREVO_SMTP_*` / `BREVO_SENDER_EMAIL`, `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URI` / `GOOGLE_TOKEN_ENCRYPTION_KEY`, and optionally `CLOUDINARY_*`, `OPENAI_API_KEY` / `GEMINI_API_KEY`.

### Google Drive OAuth 2.0 Setup (Recordings)
1. Create an OAuth 2.0 **Web application** client in Google Cloud Console and enable the **Google Drive API**.
2. Add your backend callback URL as an authorized redirect URI (default local: `http://localhost:5000/api/v1/integrations/google-drive/callback`, production: `https://<api-domain>/api/v1/integrations/google-drive/callback`).
3. Requests use narrow non-restricted scopes (`drive.file` and `userinfo.email`) and store per-user encrypted refresh tokens (`GOOGLE_TOKEN_ENCRYPTION_KEY`, AES-256-GCM).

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
