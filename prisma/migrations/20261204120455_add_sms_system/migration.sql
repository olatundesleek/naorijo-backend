-- CreateEnum
CREATE TYPE "SmsMessageStatus" AS ENUM ('PENDING', 'QUEUED', 'PROCESSING', 'SUBMITTED', 'SENT', 'DELIVERED', 'FAILED', 'REJECTED', 'CANCELLED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "SmsWalletTransactionType" AS ENUM ('CREDIT', 'DEBIT', 'REFUND', 'REVERSAL');

-- CreateEnum
CREATE TYPE "SmsWalletTransactionStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED', 'REVERSED');

-- CreateEnum
CREATE TYPE "SmsProviderStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'SUSPENDED');

-- CreateTable
CREATE TABLE "SmsGlobalSetting" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "smsVerificationEnabled" BOOLEAN NOT NULL DEFAULT true,
    "smsIncomingProcessingEnabled" BOOLEAN NOT NULL DEFAULT true,
    "smsOutgoingEnabled" BOOLEAN NOT NULL DEFAULT true,
    "verificationKeyword" TEXT NOT NULL DEFAULT 'NAORIJO',
    "perPhoneWindowSeconds" INTEGER NOT NULL DEFAULT 600,
    "perPhoneMaxAttempts" INTEGER NOT NULL DEFAULT 5,
    "perPhoneDailyMaxAttempts" INTEGER NOT NULL DEFAULT 20,
    "perCodeWindowSeconds" INTEGER NOT NULL DEFAULT 600,
    "perCodeMaxAttempts" INTEGER NOT NULL DEFAULT 3,
    "responseTemplateValid" TEXT NOT NULL DEFAULT 'NOR IJO: Your product verification was successful. Product: {productName}. Reference: {reference}.',
    "responseTemplateInvalid" TEXT NOT NULL DEFAULT 'NOR IJO: We could not verify this code. Please check the code and try again.',
    "responseTemplateExpired" TEXT NOT NULL DEFAULT 'NOR IJO: This product code is expired or no longer valid.',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmsGlobalSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsCompanySetting" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "smsVerificationEnabled" BOOLEAN NOT NULL DEFAULT true,
    "smsOutgoingEnabled" BOOLEAN NOT NULL DEFAULT true,
    "restrictedByPlatform" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmsCompanySetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsProvider" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "adapterType" TEXT NOT NULL,
    "status" "SmsProviderStatus" NOT NULL DEFAULT 'ACTIVE',
    "apiUrl" TEXT,
    "senderId" TEXT,
    "receivingNumber" TEXT,
    "webhookSecret" TEXT,
    "config" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmsProvider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsPricingRule" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "destinationPrefix" TEXT,
    "providerCostPerSegment" DECIMAL(12,4) NOT NULL,
    "sellingPricePerSegment" DECIMAL(12,4) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'NGN',
    "effectiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmsPricingRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsIncomingMessage" (
    "id" TEXT NOT NULL,
    "providerId" TEXT,
    "providerMessageId" TEXT NOT NULL,
    "senderPhone" TEXT NOT NULL,
    "receivingNumber" TEXT,
    "messageTextHash" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "normalizedCode" TEXT,
    "companyId" TEXT,
    "status" "SmsMessageStatus" NOT NULL DEFAULT 'PENDING',
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmsIncomingMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsVerificationRequest" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "incomingMessageId" TEXT,
    "companyId" TEXT,
    "itemId" TEXT,
    "productId" TEXT,
    "maskedCode" TEXT,
    "maskedPhone" TEXT,
    "verificationResult" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "SmsVerificationRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsWallet" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "balance" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'NGN',
    "lowBalanceThreshold" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "lowBalanceNotifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmsWallet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsWalletTransaction" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "type" "SmsWalletTransactionType" NOT NULL,
    "status" "SmsWalletTransactionStatus" NOT NULL DEFAULT 'COMPLETED',
    "amount" DECIMAL(14,4) NOT NULL,
    "balanceBefore" DECIMAL(14,4) NOT NULL,
    "balanceAfter" DECIMAL(14,4) NOT NULL,
    "currency" TEXT NOT NULL,
    "reversalOfId" TEXT,
    "outgoingSmsId" TEXT,
    "providerReference" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SmsWalletTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsOutgoingMessage" (
    "id" TEXT NOT NULL,
    "verificationRequestId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "companyId" TEXT,
    "recipientPhone" TEXT NOT NULL,
    "recipientMasked" TEXT NOT NULL,
    "responseText" TEXT NOT NULL,
    "segments" INTEGER NOT NULL DEFAULT 1,
    "status" "SmsMessageStatus" NOT NULL DEFAULT 'PENDING',
    "providerMessageId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "providerError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmsOutgoingMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsTransaction" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "verificationRequestId" TEXT NOT NULL,
    "outgoingSmsId" TEXT NOT NULL,
    "companyId" TEXT,
    "walletId" TEXT,
    "itemId" TEXT,
    "productId" TEXT,
    "maskedCode" TEXT,
    "maskedPhone" TEXT,
    "segments" INTEGER NOT NULL,
    "sellingPricePerSegment" DECIMAL(12,4) NOT NULL,
    "providerCostPerSegment" DECIMAL(12,4) NOT NULL,
    "companyAmount" DECIMAL(14,4) NOT NULL,
    "providerCostEstimate" DECIMAL(14,4) NOT NULL,
    "providerCostActual" DECIMAL(14,4),
    "currency" TEXT NOT NULL,
    "status" "SmsWalletTransactionStatus" NOT NULL DEFAULT 'COMPLETED',
    "reversalOfId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmsTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsProviderExpense" (
    "id" TEXT NOT NULL,
    "outgoingSmsId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "estimatedCost" DECIMAL(14,4) NOT NULL,
    "actualCost" DECIMAL(14,4),
    "currency" TEXT NOT NULL,
    "actualCurrency" TEXT,
    "exchangeRate" DECIMAL(18,8),
    "reconciled" BOOLEAN NOT NULL DEFAULT false,
    "reconciliationRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmsProviderExpense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsAuditLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "companyId" TEXT,
    "action" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "previousValue" JSONB,
    "newValue" JSONB,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SmsAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SmsCompanySetting_companyId_key" ON "SmsCompanySetting"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "SmsProvider_code_key" ON "SmsProvider"("code");

-- CreateIndex
CREATE INDEX "SmsProvider_status_code_idx" ON "SmsProvider"("status", "code");

-- CreateIndex
CREATE INDEX "SmsPricingRule_providerId_status_effectiveAt_idx" ON "SmsPricingRule"("providerId", "status", "effectiveAt");

-- CreateIndex
CREATE INDEX "SmsPricingRule_destinationPrefix_effectiveAt_idx" ON "SmsPricingRule"("destinationPrefix", "effectiveAt");

-- CreateIndex
CREATE INDEX "SmsIncomingMessage_companyId_createdAt_idx" ON "SmsIncomingMessage"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "SmsIncomingMessage_senderPhone_createdAt_idx" ON "SmsIncomingMessage"("senderPhone", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SmsIncomingMessage_providerId_providerMessageId_key" ON "SmsIncomingMessage"("providerId", "providerMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "SmsVerificationRequest_reference_key" ON "SmsVerificationRequest"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "SmsVerificationRequest_incomingMessageId_key" ON "SmsVerificationRequest"("incomingMessageId");

-- CreateIndex
CREATE INDEX "SmsVerificationRequest_companyId_requestedAt_idx" ON "SmsVerificationRequest"("companyId", "requestedAt");

-- CreateIndex
CREATE INDEX "SmsVerificationRequest_itemId_requestedAt_idx" ON "SmsVerificationRequest"("itemId", "requestedAt");

-- CreateIndex
CREATE INDEX "SmsVerificationRequest_status_expiresAt_idx" ON "SmsVerificationRequest"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "SmsWallet_companyId_key" ON "SmsWallet"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "SmsWalletTransaction_reference_key" ON "SmsWalletTransaction"("reference");

-- CreateIndex
CREATE INDEX "SmsWalletTransaction_walletId_createdAt_idx" ON "SmsWalletTransaction"("walletId", "createdAt");

-- CreateIndex
CREATE INDEX "SmsWalletTransaction_outgoingSmsId_idx" ON "SmsWalletTransaction"("outgoingSmsId");

-- CreateIndex
CREATE UNIQUE INDEX "SmsOutgoingMessage_verificationRequestId_key" ON "SmsOutgoingMessage"("verificationRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "SmsOutgoingMessage_idempotencyKey_key" ON "SmsOutgoingMessage"("idempotencyKey");

-- CreateIndex
CREATE INDEX "SmsOutgoingMessage_providerId_status_createdAt_idx" ON "SmsOutgoingMessage"("providerId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "SmsOutgoingMessage_companyId_createdAt_idx" ON "SmsOutgoingMessage"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "SmsOutgoingMessage_providerMessageId_idx" ON "SmsOutgoingMessage"("providerMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "SmsTransaction_reference_key" ON "SmsTransaction"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "SmsTransaction_verificationRequestId_key" ON "SmsTransaction"("verificationRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "SmsTransaction_outgoingSmsId_key" ON "SmsTransaction"("outgoingSmsId");

-- CreateIndex
CREATE INDEX "SmsTransaction_companyId_createdAt_idx" ON "SmsTransaction"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "SmsTransaction_status_createdAt_idx" ON "SmsTransaction"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SmsProviderExpense_outgoingSmsId_key" ON "SmsProviderExpense"("outgoingSmsId");

-- CreateIndex
CREATE INDEX "SmsProviderExpense_providerId_reconciled_createdAt_idx" ON "SmsProviderExpense"("providerId", "reconciled", "createdAt");

-- CreateIndex
CREATE INDEX "SmsAuditLog_companyId_createdAt_idx" ON "SmsAuditLog"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "SmsAuditLog_action_createdAt_idx" ON "SmsAuditLog"("action", "createdAt");

-- AddForeignKey
ALTER TABLE "SmsCompanySetting" ADD CONSTRAINT "SmsCompanySetting_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsPricingRule" ADD CONSTRAINT "SmsPricingRule_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "SmsProvider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsIncomingMessage" ADD CONSTRAINT "SmsIncomingMessage_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsVerificationRequest" ADD CONSTRAINT "SmsVerificationRequest_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsVerificationRequest" ADD CONSTRAINT "SmsVerificationRequest_incomingMessageId_fkey" FOREIGN KEY ("incomingMessageId") REFERENCES "SmsIncomingMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsWallet" ADD CONSTRAINT "SmsWallet_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsWalletTransaction" ADD CONSTRAINT "SmsWalletTransaction_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "SmsWallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsWalletTransaction" ADD CONSTRAINT "SmsWalletTransaction_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "SmsWalletTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsOutgoingMessage" ADD CONSTRAINT "SmsOutgoingMessage_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "SmsProvider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsOutgoingMessage" ADD CONSTRAINT "SmsOutgoingMessage_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsOutgoingMessage" ADD CONSTRAINT "SmsOutgoingMessage_verificationRequestId_fkey" FOREIGN KEY ("verificationRequestId") REFERENCES "SmsVerificationRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsTransaction" ADD CONSTRAINT "SmsTransaction_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsTransaction" ADD CONSTRAINT "SmsTransaction_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "SmsWallet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsTransaction" ADD CONSTRAINT "SmsTransaction_verificationRequestId_fkey" FOREIGN KEY ("verificationRequestId") REFERENCES "SmsVerificationRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsTransaction" ADD CONSTRAINT "SmsTransaction_outgoingSmsId_fkey" FOREIGN KEY ("outgoingSmsId") REFERENCES "SmsOutgoingMessage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsTransaction" ADD CONSTRAINT "SmsTransaction_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "SmsTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsProviderExpense" ADD CONSTRAINT "SmsProviderExpense_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "SmsProvider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsProviderExpense" ADD CONSTRAINT "SmsProviderExpense_outgoingSmsId_fkey" FOREIGN KEY ("outgoingSmsId") REFERENCES "SmsOutgoingMessage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsAuditLog" ADD CONSTRAINT "SmsAuditLog_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
