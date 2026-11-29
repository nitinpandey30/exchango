-- Track closed accounts so stateless JWTs can be rejected immediately while
-- anonymized shared session history remains available to other participants.
ALTER TABLE "Users" ADD COLUMN "deletedAt" TIMESTAMPTZ(6);
