-- Sign-up rules for new accounts
ALTER TABLE "PlatformSettings" ADD COLUMN "signupBlockDisposable" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "PlatformSettings" ADD COLUMN "signupBlockedDomains" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Per-customer recording policy (null = platform policy)
ALTER TABLE "Organization" ADD COLUMN "recordingAutoRecord" TEXT;
ALTER TABLE "Organization" ADD COLUMN "recordingQuality" TEXT;
ALTER TABLE "Organization" ADD COLUMN "recordingRetentionDays" INTEGER;
ALTER TABLE "Organization" ADD COLUMN "recordingStorage" TEXT;
ALTER TABLE "Organization" ADD COLUMN "recordingStorageQuotaGb" INTEGER;
ALTER TABLE "Organization" ADD COLUMN "recordingWatermark" BOOLEAN;
ALTER TABLE "Organization" ADD COLUMN "recordingOnlyAdminsDownload" BOOLEAN;

-- Support ticket replies
CREATE TABLE "SupportTicketMessage" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "authorId" TEXT,
    "authorName" TEXT NOT NULL,
    "fromAdmin" BOOLEAN NOT NULL DEFAULT false,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SupportTicketMessage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SupportTicketMessage_ticketId_createdAt_idx" ON "SupportTicketMessage"("ticketId", "createdAt");
ALTER TABLE "SupportTicketMessage" ADD CONSTRAINT "SupportTicketMessage_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
