CREATE TYPE "CompanyVerificationStatus" AS ENUM ('PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED');

ALTER TABLE "Company"
ADD COLUMN "verificationStatus" "CompanyVerificationStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN "verifiedAt" TIMESTAMP(3),
ADD COLUMN "verifiedById" TEXT,
ADD COLUMN "companyPhone" TEXT,
ADD COLUMN "companyEmail" TEXT;

CREATE INDEX "Company_verificationStatus_createdAt_idx" ON "Company"("verificationStatus", "createdAt");

CREATE TABLE "CompanyVerification" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "submittedById" TEXT NOT NULL,
    "cacNumber" TEXT NOT NULL,
    "cacCertificateUrl" TEXT NOT NULL,
    "memorandumArticlesUrl" TEXT,
    "cacStatusReportUrl" TEXT,
    "authorizationLetterUrl" TEXT NOT NULL,
    "boardResolutionUrl" TEXT,
    "companySecretaryName" TEXT NOT NULL,
    "companySecretaryEmail" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CompanyVerification_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CompanyVerification_companyId_submittedAt_idx" ON "CompanyVerification"("companyId", "submittedAt");
CREATE INDEX "CompanyVerification_cacNumber_idx" ON "CompanyVerification"("cacNumber");

CREATE TABLE "CompanyVerificationHistory" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "changedById" TEXT NOT NULL,
    "previousStatus" "CompanyVerificationStatus" NOT NULL,
    "newStatus" "CompanyVerificationStatus" NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompanyVerificationHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CompanyVerificationHistory_companyId_createdAt_idx" ON "CompanyVerificationHistory"("companyId", "createdAt");
CREATE INDEX "CompanyVerificationHistory_changedById_createdAt_idx" ON "CompanyVerificationHistory"("changedById", "createdAt");

ALTER TABLE "Company"
ADD CONSTRAINT "Company_verifiedById_fkey"
FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "CompanyVerification"
ADD CONSTRAINT "CompanyVerification_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "CompanyVerification_submittedById_fkey"
FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "CompanyVerification_reviewedById_fkey"
FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "CompanyVerificationHistory"
ADD CONSTRAINT "CompanyVerificationHistory_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "CompanyVerificationHistory_changedById_fkey"
FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
