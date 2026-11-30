import { prisma } from '../db/index.js';
import { RoomServiceClient, WebhookReceiver } from 'livekit-server-sdk';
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
  // `/join` is only a client acknowledgement. Completion requires a signed
  // LiveKit start event, even if the legacy startedAt column is populated.
  const startAt = participantStart?.eventCreatedAt || roomStart?.eventCreatedAt;

  if (!startAt) return;
  if (!session.startedAt) {
    await tx.session.update({ where: { id: sessionId }, data: { startedAt: startAt } });
  }
  if (!finish || session.endedAt) return;

  const endedAt = finish.eventCreatedAt;
  if (!endedAt) return;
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
  const advisory = await prisma.$queryRaw`SELECT pg_try_advisory_lock(hashtext('exchango-livekit-reconciliation')) AS locked`;
  if (!advisory[0]?.locked) return;

  try {
    const pending = await prisma.liveKitWebhookEvent.findMany({
      where: { eventType: 'room_finished', quarantinedAt: null, session: { status: 'SCHEDULED' } },
      select: { sessionId: true },
      distinct: ['sessionId'],
      take: 100
    });

    for (const item of pending) {
      await prisma.$transaction((tx) => completeFromEvents(tx, item.sessionId));
    }

    const timeoutMinutes = Math.max(1, Number(process.env.LIVEKIT_STUCK_SESSION_TIMEOUT_MINUTES) || 180);
    const cutoff = new Date(Date.now() - timeoutMinutes * 60 * 1000);
    const overdue = await prisma.session.findMany({
      where: {
        status: 'SCHEDULED',
        startedAt: { not: null },
        scheduledAt: { lt: cutoff },
        endedAt: null,
        liveKitWebhookEvents: {
          some: {
            eventType: { in: ['room_started', 'participant_joined'] },
            quarantinedAt: null
          }
        }
      },
      select: { id: true, scheduledAt: true, startedAt: true, durationMinutes: true },
      take: 100
    });

    const liveKitUrl = process.env.LIVEKIT_URL;
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    if (liveKitUrl && apiKey && apiSecret) {
      const roomService = new RoomServiceClient(liveKitUrl.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:'), apiKey, apiSecret);
      for (const session of overdue) {
        const roomName = `peersy-${session.id}`;
        const activeRooms = await roomService.listRooms([roomName]);
        const expectedEnd = new Date(new Date(session.scheduledAt).getTime() + (session.durationMinutes || 60) * 60000);
        if (activeRooms.length === 0 && expectedEnd < cutoff) {
          await prisma.$transaction(async (tx) => {
            const locked = await tx.$queryRaw`SELECT * FROM "Sessions" WHERE id = ${session.id} FOR UPDATE`;
            const current = locked[0];
            if (!current || current.status !== 'SCHEDULED' || current.endedAt) return;

            // An inactive room proves the room is no longer active, but does
            // not provide its actual end timestamp. Preserve the session for
            // admin investigation instead of guessing duration or settling.
            await tx.liveKitWebhookEvent.upsert({
              where: { eventId: `reconciliation:missing-end:${session.id}` },
              create: {
                eventId: `reconciliation:missing-end:${session.id}`,
                sessionId: session.id,
                eventType: 'reconciliation_quarantine',
                quarantinedAt: new Date(),
                quarantineReason: 'Room inactive but no valid room_finished timestamp'
              },
              update: {}
            });
          });
        }
      }
    }

    const neverStarted = await prisma.session.findMany({
      where: { status: 'SCHEDULED', startedAt: null, scheduledAt: { lt: cutoff }, endedAt: null },
      select: { id: true, scheduledAt: true, durationMinutes: true },
      take: 100
    });
    for (const session of [...neverStarted]) {
      const expectedEnd = new Date(new Date(session.scheduledAt).getTime() + (session.durationMinutes || 60) * 60000);
      if (expectedEnd < cutoff) {
        console.error('LiveKit session never started and requires investigation', { sessionId: session.id, scheduledAt: session.scheduledAt });
      }
    }

    if (!liveKitUrl || !apiKey || !apiSecret) {
      console.error('LiveKit reconciliation skipped active-room checks: LIVEKIT_URL/API credentials are not configured');
    }
  } finally {
    await prisma.$queryRaw`SELECT pg_advisory_unlock(hashtext('exchango-livekit-reconciliation'))`;
  }
};

export { handleLiveKitWebhook, reconcileLiveKitWebhookEvents };
