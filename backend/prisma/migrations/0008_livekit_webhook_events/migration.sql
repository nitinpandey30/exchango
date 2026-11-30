CREATE TABLE "LiveKitWebhookEvents" (
    "id" UUID NOT NULL,
    "eventId" VARCHAR(255) NOT NULL,
    "sessionId" UUID NOT NULL,
    "eventType" VARCHAR(100) NOT NULL,
    "eventCreatedAt" TIMESTAMPTZ(6),
    "receivedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LiveKitWebhookEvents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LiveKitWebhookEvents_eventId_key" ON "LiveKitWebhookEvents"("eventId");
CREATE INDEX "LiveKitWebhookEvents_sessionId_eventType_idx" ON "LiveKitWebhookEvents"("sessionId", "eventType");
ALTER TABLE "LiveKitWebhookEvents" ADD CONSTRAINT "LiveKitWebhookEvents_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
