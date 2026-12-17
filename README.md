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
Populate `MONGODB_URI`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, and optionally `CLOUDINARY_*`, `BREVO_SMTP_*` / `BREVO_SENDER_EMAIL`, `OPENAI_API_KEY` / `GEMINI_API_KEY`.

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
- **Backend + Separate Worker (Render):** Use `render.yaml` (`meridian-backend` web service + `meridian-worker` background worker running `npm run worker`).
- **Cloudinary Note:** Enable *"Allow delivery of PDF and ZIP files"* in Cloudinary Console → Settings → Security if sharing PDFs on free plans.
