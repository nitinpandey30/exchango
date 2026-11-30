ALTER TABLE "LiveKitWebhookEvents"
ADD COLUMN "quarantinedAt" TIMESTAMPTZ(6),
ADD COLUMN "quarantineReason" VARCHAR(255);
