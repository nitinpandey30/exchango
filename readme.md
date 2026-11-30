# Exchango

Exchango is a peer-to-peer learning platform where people teach skills, learn from other members, and arrange structured one-to-one sessions. Sessions support barter or platform credits, scheduling, messaging, notifications, reviews, availability management, and LiveKit video meetings.

## Features

- Email/password and Google OAuth authentication.
- Profiles with biographies, avatars, teaching skills, learning skills, and availability.
- Skill search with filtering and pagination.
- Session requests, time proposals, scheduling, barter, and credit escrow/settlement.
- Session chat, unread counts, notifications, and reviews.
- LiveKit audio/video meetings with screen sharing, in-room chat, and timing.
- Teacher no-show reports with administrator review, warnings, and bans.
- Admin dashboard and an RSS skills feed.
- Secure account deletion with confirmation, re-authentication, transactional cleanup, and anonymized shared history.

## Technology stack

- **Frontend:** React 18, TypeScript, Vite, React Router, Tailwind CSS, Radix UI, Axios, LiveKit React components, LiveKit Client, Recharts, React Hook Form, date-fns, Lucide, and Sonner.
- **Backend:** Node.js, Express 5, ES modules, Prisma 7, PostgreSQL, JWT, bcrypt, Passport Google OAuth, LiveKit Server SDK, Resend, Helmet, CORS, rate limiting, and express-validator.
- **Database:** PostgreSQL managed through Prisma schema and committed migrations.
- **Deployment:** Vercel-compatible frontend and Node/Render-compatible backend.

## Project structure

```text
.
├── client/                    React/Vite frontend
│   ├── src/app/App.tsx        Routes and protected routes
│   ├── src/app/context/       Authentication state
│   ├── src/app/pages/         Public, dashboard, and meeting pages
│   ├── src/app/components/    Reusable UI and feature components
│   ├── src/app/services/      Axios API client and services
│   └── public/                Static assets and SEO files
├── backend/                   Express API
│   ├── controllers/           Handlers and business logic
│   ├── routes/                Routes and validation wiring
│   ├── middlewares/           JWT, validation, and rate limiting
│   ├── services/              Credits, mail, notifications, reminders
│   ├── prisma/                Schema and migrations
│   ├── db/                    Prisma/PostgreSQL initialization
│   └── index.js               API entry point
├── API_DOCUMENTATION.md       API reference
└── readme.md                  Project documentation
```

## Prerequisites

- Node.js 20.19.0 or newer (required by Prisma 7)
- npm or pnpm
- PostgreSQL
- LiveKit Cloud or a self-hosted LiveKit server for meetings
- Google OAuth credentials if Google sign-in is enabled
- Resend credentials and a verified sender if email is enabled

## Local installation

```bash
git clone <repository-url>
cd <repository-directory>

cd backend
npm install

cd ../client
npm install
```

Create `backend/.env` from `backend/.env.example`. The client has no committed `.env.example`; create `client/.env.local` using the variables below.

Run the backend:

```bash
cd backend
npm run db:generate
npm run db:migrate:dev
npm run dev
```

In another terminal, run the frontend:

```bash
cd client
npm run dev
```

Defaults are `http://localhost:5173` for the frontend and `http://localhost:8000` for the API.

## Environment variables

### Backend

Use `backend/.env.example` as the source of truth:

| Variable | Purpose |
| --- | --- |
| `PORT` | API port; defaults to `8000`. |
| `DATABASE_URL` | PostgreSQL connection string. |
| `JWT_SECRET` | Strong secret for access tokens. |
| `NODE_ENV` | Runtime mode; production enforces stronger JWT requirements. |
| `DB_SSL_REJECT_UNAUTHORIZED` | Optional database certificate setting; normally leave enabled. |
| `CLIENT_URL` | Allowed frontend origin and OAuth redirect destination. |
| `SITE_URL` | Public URL used by the RSS feed. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Initial administrator bootstrap credentials. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth credentials. |
| `LIVEKIT_URL` | LiveKit WebSocket URL; the backend converts it to the HTTPS room-service URL for reconciliation. |
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Server-only LiveKit credentials. |
| `LIVEKIT_STUCK_SESSION_TIMEOUT_MINUTES` | Optional monitoring threshold after expected end; defaults to `180`. It flags incomplete sessions for investigation without settling credits. |
| `RESEND_API_KEY`, `MAIL_FROM` | Email provider credentials and sender. |

Never commit real credentials. Configure LiveKit to send its signed webhook to `/api/livekit/webhook` on the deployed API.

### Frontend

Create `client/.env.local`:

```dotenv
VITE_API_URL=http://localhost:8000/api
VITE_LIVEKIT_URL=wss://your-livekit-project.livekit.cloud
```

`VITE_API_URL` includes `/api`; `VITE_LIVEKIT_URL` is the LiveKit WebSocket URL. Never expose LiveKit API secrets in frontend variables.

## Database and Prisma

The Prisma schema models users, skills, sessions, reviews, chat messages, time proposals, availability slots, notifications, session read markers, and no-show reports.

```bash
cd backend
npm run db:generate       # Generate Prisma Client
npm run db:migrate:dev    # Create/apply development migrations
npm run db:migrate        # Apply committed migrations in deployment
npm run db:studio         # Open Prisma Studio
```

Migrations live in `backend/prisma/migrations`. Production should run `db:generate` and `db:migrate` before serving traffic.

## Development commands

Frontend: `npm run dev`, `npm run build`

Backend: `npm run dev`, `npm start`, `npm run db:generate`, `npm run db:migrate:dev`, `npm run db:migrate`, `npm run db:studio`

## Application workflow and roles

1. A user registers or signs in.
2. The user manages profile, teaching/learning skills, and availability.
3. A learner finds a skill and requests a teacher session.
4. The teacher accepts, choosing barter or credits, or participants propose and agree on a time.
5. A scheduled session opens ten minutes before its start. Both participants receive scoped LiveKit tokens for that session room.
6. Participants use audio, video, screen sharing, in-room chat, and session controls.
7. Join/leave events and LiveKit webhooks record timing; credit sessions settle when completed.
8. Participants review each other. Teachers can submit learner no-show reports for administrator review.

- **Learner:** requests sessions, proposes times, attends, and reviews teachers.
- **Teacher:** offers skills, accepts requests, hosts sessions, and may report learner no-shows.
- **Administrator:** reviews platform data and no-show reports and manages bans/warnings.

## Deployment

### Vercel frontend

Deploy `client` as a Vite application and set:

```dotenv
VITE_API_URL=https://your-api.example.com/api
VITE_LIVEKIT_URL=wss://your-livekit-project.livekit.cloud
```

`client/vercel.json` rewrites frontend routes to the SPA entry point.

### Render backend

Deploy `backend` as a Node service with `npm start`. Configure all backend variables and use a PostgreSQL database:

```bash
npm run db:generate
npm run db:migrate
npm start
```

Set `CLIENT_URL` to the Vercel origin and register the LiveKit webhook against the deployed API. `backend/vercel.json` also contains a Vercel Node configuration, but the normal deployment model is an Express Node service.

## Future improvements

- Add automated frontend/backend tests and CI.
- Add stronger meeting reconnection and recovery UX.
- Add persisted unread state for in-meeting LiveKit chat.
- Add LiveKit observability and billing reconciliation.
- Add API versioning and generated client types.
