interface SessionTiming {
  status: string;
  scheduledAt?: string | null;
  durationMinutes?: number | null;
}

export function getSessionEnd(session: SessionTiming): Date | null {
  if (!session.scheduledAt) return null;
  const start = new Date(session.scheduledAt);
  if (Number.isNaN(start.getTime())) return null;
  return new Date(start.getTime() + (session.durationMinutes || 60) * 60 * 1000);
}

export function isExpiredScheduled(session: SessionTiming, now = new Date()): boolean {
  const end = getSessionEnd(session);
  return session.status === 'SCHEDULED' && !!end && end.getTime() <= now.getTime();
}

export function getSessionDisplayStatus(session: SessionTiming, now = new Date()): string {
  return isExpiredScheduled(session, now) ? 'CLOSED' : session.status;
}

export function isSessionJoinable(session: SessionTiming, now = new Date()): boolean {
  if (getSessionDisplayStatus(session, now) !== 'SCHEDULED' || !session.scheduledAt) return false;
  const start = new Date(session.scheduledAt);
  const end = getSessionEnd(session);
  if (Number.isNaN(start.getTime()) || !end) return false;
  return now.getTime() >= start.getTime() - 10 * 60 * 1000 && now.getTime() <= end.getTime();
}
