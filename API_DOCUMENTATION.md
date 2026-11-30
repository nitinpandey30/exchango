# Exchango API documentation

This reference describes the Express API implemented in `backend/`.

## Base URL and response format

Local base URL:

```text
http://localhost:8000/api
```

Production uses the deployed backend origin followed by `/api`.

Most controller responses use:

```json
{
  "statusCode": 200,
  "data": {},
  "message": "Success",
  "success": true
}
```

Validation and infrastructure errors may use `{ "success": false, "message": "..." }`; application errors may also include `data: null` and an `errors` array.

## Health and API reference

- `GET /` — public health response: `Exchango API is running`.
- `GET /api/docs` — Swagger UI generated from the backend OpenAPI definition.

## Authentication and authorization

Protected endpoints require:

```http
Authorization: Bearer <jwt>
Content-Type: application/json
```

JWTs last 24 hours. The API validates the token issuer/audience and rechecks that the account exists and is not banned on each protected request. Missing credentials return `401`; invalid tokens return `403`; deleted accounts return `401`; banned accounts return `403`.

Session endpoints additionally restrict access to the session’s teacher or learner. No-show reporting is teacher-only. Admin endpoints require a valid JWT and `isAdmin`.

## Authentication

### `POST /auth/register`

Public. Body:

```json
{ "name": "Asha Rao", "email": "asha@example.com", "password": "strongpass1" }
```

Name is required and max 100 characters. Password must be at least 8 characters and contain a letter and number. Success is `201`, with `data.userId`, `data.token`, and `data.user` (`id`, `name`, `email`, `credits`). Existing email: `409`.

### `POST /auth/login`

Public. Body:

```json
{ "email": "asha@example.com", "password": "strongpass1" }
```

Success is `200` with `data.token` and `data.user`. Invalid credentials: `401`; banned account: `403`; Google-only account: `400`.

### `GET /auth/google`

Public. Starts Google OAuth.

### `GET /auth/google/callback`

Public OAuth callback. Success redirects to `CLIENT_URL/oauth/callback?token=<jwt>`; failure redirects to `/login`.

## Users

All endpoints in this section are protected.

### `GET /users/profile`

Returns the authenticated profile, including skills.

### `PUT /users/profile`

Optional body:

```json
{ "bio": "I teach photography.", "skillsToTeach": ["Photography"], "skillsToLearn": ["Spanish"] }
```

Bio max 500 characters; each skill array max 30 strings; each string max 50 characters. Returns the updated profile.

### `PUT /users/profile/password`

```json
{ "currentPassword": "oldpass1", "newPassword": "newpass2" }
```

The new password must be at least 8 characters and contain a letter and number. Google-only accounts cannot change passwords; incorrect current password returns `401`.

### `GET /users/:userId/public`

Returns a public profile. `userId` must be a UUID. Missing user: `404`.

## Skills

### `GET /skills/search`

Public query parameters:

- `query` optional, comma-separated case-insensitive partial names, max 500 characters.
- `type` optional: `TEACH` or `LEARN`.
- `page` optional, default `1`.
- `pageSize` optional, default `20`, limited to `1..50`.

Example success data:

```json
{
  "data": [{
    "id": "uuid", "name": "Photography", "type": "TEACH",
    "user": { "id": "uuid", "name": "Asha Rao", "bio": null, "credits": 60, "avatar": null }
  }],
  "pagination": { "page": 1, "pageSize": 20, "total": 1, "totalPages": 1 }
}
```

Invalid query values return `400`.

## Sessions

All session endpoints are protected. Session IDs must be UUIDs.

### `POST /sessions/request`

The authenticated user becomes the learner.

```json
{
  "teacherId": "uuid",
  "skillId": "uuid",
  "topic": "Portrait photography",
  "scheduledAt": "2026-12-15T14:00:00.000Z",
  "durationMinutes": 60,
  "mode": "CREDITS"
}
```

`teacherId` and `topic` are required. `skillId` and `scheduledAt` are optional. Duration is `15..480`; mode is `BARTER` or `CREDITS`, defaulting to `BARTER`. Success is `201` with the created session. Self-request: `400`; unknown/banned teacher: `404`/`403`; insufficient credits: `400`.

### `GET /sessions`

Returns the current user’s sessions, newest first, with teacher, learner, skill, reviews, and `myReview`.

### `GET /sessions/unread-counts`

Returns an object mapping session IDs to persisted unread chat-message counts. Zero-count sessions are omitted.

### `GET /sessions/:id`

Returns one session with participants, skill, reviews, and `myReview`. Non-participant: `403`; missing session: `404`.

### `PUT /sessions/:id/accept`

Teacher-only. Body:

```json
{ "mode": "BARTER", "scheduledAt": "2026-12-15T14:00:00.000Z" }
```

Accepts a pending request, sets it to `SCHEDULED`, reserves credits when applicable, and creates the meeting link. Non-teacher/non-pending: `403`/`400`.

### `PUT /sessions/:id` and `PUT /sessions/:id/status`

Updates status. Body:

```json
{ "status": "COMPLETED", "actualDuration": 60 }
```

Allowed statuses: `SCHEDULED`, `COMPLETED`, `CANCELLED`. `actualDuration` is optional and limited to `0..600`. Completion requires a started scheduled meeting; credit sessions settle during completion. Scheduled sessions cannot be cancelled. Invalid transitions: `400`.

### `POST /sessions/:id/join`

Participant-only. Records the first meeting start time. The session must be scheduled and have a scheduled time.

### `POST /sessions/:id/leave`

Participant-only. Records that the participant left the meeting request. It does not end the session, calculate authoritative duration, or settle credits; completion and settlement are driven by the signed LiveKit `room_finished` webhook.

### `POST /sessions/:id/no-show`

Teacher-only, after the configured two-minute grace period:

```json
{ "reason": "Learner did not join." }
```

Creates a pending administrator report. It does not immediately ban the learner.

### `POST /sessions/:sessionId/review`

Participant-only for completed sessions:

```json
{ "rating": 5, "comment": "Great session." }
```

Rating is `1..5`; comment is optional and max 1000 characters. One review per reviewer/session.

### `GET /sessions/:sessionId/token`

Participant-only. Returns a scoped LiveKit token and room name:

```json
{ "token": "<livekit-jwt>", "roomName": "<session-room-name>" }
```

The session must be scheduled, have a scheduled time, and be within the join window: ten minutes before start through the scheduled duration. Outside the window: `400`; non-participant: `403`; missing LiveKit configuration: `500`.

## Session chat and proposals

All endpoints below require authentication and session participation.

- `GET /sessions/:sessionId/messages` — returns ascending messages with sender `id`, `name`, and `avatar`; fetching marks the user’s messages read.
- `POST /sessions/:sessionId/messages` — body `{ "content": "..." }`; content is required and max 2000 characters; success `201` and notifies the other participant.
- `GET /sessions/:sessionId/proposals` — returns time proposals.
- `POST /sessions/:sessionId/proposals` — body `{ "proposedAt": "2026-12-15T14:00:00.000Z" }`; ISO timestamp must be in the future.
- `POST /sessions/:sessionId/proposals/:proposalId/respond` — body `{ "accept": true }`; only the other participant may respond. Acceptance schedules the session and declines other pending proposals.

Proposal failures include invalid dates, closed session state, missing proposals, responding twice, and responding to one’s own proposal (`400`/`404`).

## Availability

All endpoints are protected.

- `GET /availability/mine` — current user’s slots.
- `GET /availability/user/:userId` — another user’s slots; UUID required.
- `POST /availability` — body `{ "dayOfWeek": 1, "startTime": "09:00", "endTime": "17:00" }`; day is `0..6`, times are `HH:mm`, and start must precede end; success `201`.
- `PUT /availability` — body `{ "slots": [...] }`; replaces all current slots.
- `DELETE /availability/:id` — removes an owned slot; missing slot: `404`.

## Notifications

All endpoints are protected:

- `GET /notifications` — current user’s notifications.
- `GET /notifications/unread-count` — returns `{ "count": number }`.
- `PUT /notifications/read-all` — returns `{ "ok": true }`.
- `PUT /notifications/:id/read` — marks one UUID notification read.

## Administration

All routes require an authenticated admin.

- `GET /admin/dashboard` — platform summary counts.
- `GET /admin/users?q=&page=&pageSize=` — paginated users; defaults page `1`, size `25`.
- `GET /admin/sessions` — session list with participant details.
- `GET /admin/reports` — no-show reports.
- `PUT /admin/users/:userId/ban` — body `{ "banned": true }`; admins cannot ban themselves.
- `PUT /admin/users/:userId/reset-warnings` — resets warnings.
- `PUT /admin/reports/:reportId/review` — body `{ "approve": true, "note": "..." }`; reviews a pending report.

Invalid IDs: `400`; missing resources: `404`; non-admin: `403`.

## Public feed

### `GET /feeds/skills.rss`

Returns the public RSS feed of skills. Absolute URLs use `SITE_URL` when configured.

## LiveKit webhook

### `POST /livekit/webhook`

Called by LiveKit with the raw request body and signed `Authorization` header. The server verifies the signature using `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`, then records room/participant timing for recognized session room names. Missing configuration: `503`; invalid signature: `401`; unrelated room names are acknowledged and ignored.

## Common errors and controls

- `400` validation or invalid state
- `401` missing credentials or deleted account
- `403` invalid token, banned account, or insufficient permission
- `404` missing resource
- `409` duplicate resource
- `413` body too large
- `429` rate limit exceeded
- `500` unexpected server error

The API also applies CORS allowlisting, Helmet security headers, a 100 KB JSON body limit, global rate limiting, and stricter rate limiting for authentication and session requests.
