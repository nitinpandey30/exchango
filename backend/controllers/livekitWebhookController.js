import { prisma } from '../db/index.js';
import { WebhookReceiver } from 'livekit-server-sdk';
import { ApiResponse } from '../utils/ApiResponse.js';
import { settleCredits } from '../services/creditsService.js';

let receiver = null;
const getReceiver = () => {
  if (process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET) {
    receiver = new WebhookReceiver(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET);
  }
  return receiver;
};

const completeFromEvents = async (tx, sessionId) => {
  const locked = await tx.$queryRaw`SELECT * FROM "Sessions" WHERE id = ${sessionId} FOR UPDATE`;
  const session = locked[0];
  if (!session || session.status === 'COMPLETED' || session.status !== 'SCHEDULED') return;

  const events = await tx.liveKitWebhookEvent.findMany({
    where: { sessionId, quarantinedAt: null, eventType: { in: ['room_started', 'participant_joined', 'room_finished'] } },
    orderBy: { eventCreatedAt: 'asc' }
  });
  const participantStart = events.find((item) => item.eventType === 'participant_joined');
  const roomStart = events.find((item) => item.eventType === 'room_started');
  const finish = events.find((item) => item.eventType === 'room_finished');
  const startAt = session.startedAt || participantStart?.eventCreatedAt || roomStart?.eventCreatedAt;

  if (!startAt) return;
  if (!session.startedAt) {
    await tx.session.update({ where: { id: sessionId }, data: { startedAt: startAt } });
  }
  if (!finish || session.endedAt) return;

  const endedAt = finish.eventCreatedAt || new Date();
  const elapsedMs = endedAt.getTime() - new Date(startAt).getTime();
  if (elapsedMs <= 0) {
    await tx.liveKitWebhookEvent.update({
      where: { id: finish.id },
      data: { quarantinedAt: new Date(), quarantineReason: 'room_finished precedes session start' }
    });
    console.error('LiveKit event quarantined: finish precedes start', { sessionId, eventId: finish.eventId });
    return;
  }
  const minutes = Math.ceil(elapsedMs / 60000);

  if (session.mode === 'CREDITS') {
    await settleCredits(tx, { session: { ...session, actualDurationMinutes: minutes } });
  }
  await tx.session.update({
    where: { id: sessionId },
    data: { status: 'COMPLETED', endedAt, actualDurationMinutes: minutes, creditsReserved: 0 }
  });
};

const handleLiveKitWebhook = async (req, res) => {
  const rcv = getReceiver();
  if (!rcv) return res.status(503).json({ success: false, message: 'LiveKit webhook not configured' });

  let event;
  try {
    const body = req.body?.toString?.() || '';
    event = await rcv.receive(body, req.headers.authorization || '');
  } catch (error) {
    console.error('Invalid LiveKit webhook signature:', error.message);
    return res.status(401).json({ success: false, message: 'Invalid signature' });
  }

  const roomName = event.room?.name || '';
  if (!roomName || !roomName.startsWith('peersy-')) {
    return res.json(new ApiResponse(200, { received: true }, 'Ignored'));
  }
  const sessionId = roomName.slice('peersy-'.length);
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRe.test(sessionId) || !event.id) {
    return res.json(new ApiResponse(200, { received: true }, 'Ignored'));
  }

  const eventMilliseconds = Number(event.createdAt) * 1000;
  const validEventTimestamp = Number.isFinite(eventMilliseconds) && eventMilliseconds > 0;
  const receivedAt = new Date();

  try {
    await prisma.$transaction(async (tx) => {
      await tx.liveKitWebhookEvent.create({
        data: {
          eventId: event.id,
          sessionId,
          eventType: event.event,
          eventCreatedAt: validEventTimestamp ? new Date(eventMilliseconds) : null,
          receivedAt,
          quarantinedAt: validEventTimestamp ? null : receivedAt,
          quarantineReason: validEventTimestamp ? null : 'missing or invalid LiveKit createdAt'
        }
      });
      if (validEventTimestamp) await completeFromEvents(tx, sessionId);
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      return res.json(new ApiResponse(200, { received: true, duplicate: true }, 'Already processed'));
    }
    console.error('LiveKit webhook processing failed:', error);
    return res.status(500).json({ success: false, message: 'Webhook processing failed' });
  }

  return res.json(new ApiResponse(200, { received: true, quarantined: !validEventTimestamp }, validEventTimestamp ? 'OK' : 'Quarantined'));
};

const reconcileLiveKitWebhookEvents = async () => {
  await prisma.$transaction(async (tx) => {
    const advisory = await tx.$queryRaw`SELECT pg_try_advisory_xact_lock(hashtext('exchango-livekit-reconciliation')) AS locked`;
    if (!advisory[0]?.locked) return;

    const pending = await tx.liveKitWebhookEvent.findMany({
      where: { eventType: 'room_finished', quarantinedAt: null, session: { status: 'SCHEDULED' } },
      select: { sessionId: true },
      distinct: ['sessionId'],
      take: 100
    });
    for (const item of pending) {
      await completeFromEvents(tx, item.sessionId);
    }

    const timeoutMinutes = Math.max(1, Number(process.env.LIVEKIT_STUCK_SESSION_TIMEOUT_MINUTES) || 180);
    const cutoff = new Date(Date.now() - timeoutMinutes * 60 * 1000);
    const overdue = await tx.session.findMany({
      where: { status: 'SCHEDULED', scheduledAt: { lt: cutoff }, endedAt: null },
      select: { id: true, scheduledAt: true, durationMinutes: true },
      take: 100
    });
    for (const session of overdue) {
      const expectedEnd = new Date(new Date(session.scheduledAt).getTime() + (session.durationMinutes || 60) * 60000);
      if (expectedEnd < cutoff) {
        console.error('LiveKit session appears stuck without room_finished', {
          sessionId: session.id,
          scheduledAt: session.scheduledAt,
          expectedEnd,
          timeoutMinutes
        });
      }
    }
  });
};

export { handleLiveKitWebhook, reconcileLiveKitWebhookEvents };
