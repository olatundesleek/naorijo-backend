import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../middleware/errorHandler.js';
import { serializableTransaction } from '../../lib/serializableTransaction.js';
import {
  deleteCompanyVerificationDocument,
  openCompanyVerificationDocument,
  uploadCompanyVerificationDocument
} from '../../lib/companyVerificationStorage.js';

const documentFields = {
  cacCertificate: 'cacCertificateUrl',
  memorandumArticles: 'memorandumArticlesUrl',
  cacStatusReport: 'cacStatusReportUrl',
  authorizationLetter: 'authorizationLetterUrl',
  boardResolution: 'boardResolutionUrl'
};

const allowedTransitions = {
  PENDING: ['UNDER_REVIEW', 'SUSPENDED'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED', 'SUSPENDED'],
  APPROVED: ['UNDER_REVIEW', 'SUSPENDED'],
  REJECTED: ['UNDER_REVIEW', 'SUSPENDED'],
  SUSPENDED: ['UNDER_REVIEW', 'APPROVED']
};

function documentReference(companyId, type, value) {
  return value ? `/api/v1/platform-admin/companies/${encodeURIComponent(companyId)}/verification/documents/${type}` : null;
}

function safeVerification(verification, companyId) {
  if (!verification) return null;
  return {
    id: verification.id,
    cacNumber: verification.cacNumber,
    companySecretaryName: verification.companySecretaryName,
    companySecretaryEmail: verification.companySecretaryEmail,
    submittedAt: verification.submittedAt,
    reviewedAt: verification.reviewedAt,
    reviewedById: verification.reviewedById,
    rejectionReason: verification.rejectionReason,
    documents: Object.fromEntries(Object.entries(documentFields).map(([type, field]) => [
      type,
      documentReference(companyId, type, verification[field])
    ]))
  };
}

async function removeUploadedDocuments(references) {
  await Promise.all(references.map((reference) => deleteCompanyVerificationDocument(reference)));
}

export async function submitCompanyVerification(companyId, actorId, input, files) {
  const uploadedReferences = [];
  const uploadedByField = {};
  try {
    for (const [field, file] of Object.entries(files)) {
      if (!file) continue;
      const reference = await uploadCompanyVerificationDocument({ companyId, ...file });
      uploadedReferences.push(reference);
      uploadedByField[documentFields[field]] = reference;
    }

    return await serializableTransaction(async (tx) => {
      const company = await tx.company.findUnique({
        where: { id: companyId },
        select: { id: true, isActive: true, verificationStatus: true }
      });
      if (!company) throw new AppError(404, 'NOT_FOUND', 'Resource not found');
      if (!company.isActive) throw new AppError(403, 'COMPANY_INACTIVE', 'An inactive company cannot submit verification documents');
      if (company.verificationStatus === 'UNDER_REVIEW') {
        throw new AppError(409, 'VERIFICATION_ALREADY_UNDER_REVIEW', 'A company verification submission is already under review');
      }
      if (!['PENDING', 'REJECTED'].includes(company.verificationStatus)) {
        throw new AppError(409, 'VERIFICATION_SUBMISSION_NOT_ALLOWED', 'This company cannot submit verification documents in its current status');
      }

      const changed = await tx.company.updateMany({
        where: { id: companyId, isActive: true, verificationStatus: company.verificationStatus },
        data: { verificationStatus: 'UNDER_REVIEW' }
      });
      if (changed.count !== 1) {
        throw new AppError(409, 'VERIFICATION_SUBMISSION_CONFLICT', 'The company verification status changed; retry the submission');
      }
      const verification = await tx.companyVerification.create({
        data: {
          companyId,
          submittedById: actorId,
          cacNumber: input.cacNumber,
          companySecretaryName: input.companySecretaryName,
          companySecretaryEmail: input.companySecretaryEmail,
          ...uploadedByField
        }
      });
      await tx.companyVerificationHistory.create({
        data: {
          companyId,
          changedById: actorId,
          previousStatus: company.verificationStatus,
          newStatus: 'UNDER_REVIEW'
        }
      });
      await tx.auditLog.create({
        data: {
          actorId,
          companyId,
          action: 'company.verification_submitted',
          entityType: 'CompanyVerification',
          entityId: verification.id
        }
      });
      return safeVerification(verification, companyId);
    });
  } catch (error) {
    await removeUploadedDocuments(uploadedReferences);
    throw error;
  }
}

export async function listCompanyVerifications({ status, page, pageSize, search }) {
  const where = {
    verificationStatus: status,
    ...(search ? {
      OR: [
        { name: { contains: search, mode: 'insensitive' } },
        { verifications: { some: { cacNumber: { contains: search, mode: 'insensitive' } } } }
      ]
    } : {})
  };
  const [companies, total] = await Promise.all([
    prisma.company.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        displayId: true,
        name: true,
        verificationStatus: true,
        verifiedAt: true,
        verifications: {
          orderBy: { submittedAt: 'desc' },
          take: 1
        }
      }
    }),
    prisma.company.count({ where })
  ]);
  return {
    companies: companies.map(({ verifications, ...company }) => ({
      ...company,
      verification: safeVerification(verifications[0], company.id)
    })),
    page,
    pageSize,
    total
  };
}

async function findCompany(companyId, db = prisma) {
  const company = await db.company.findFirst({
    where: { OR: [{ id: companyId }, { displayId: companyId }] },
    select: {
      id: true,
      displayId: true,
      name: true,
      isActive: true,
      verificationStatus: true,
      verifiedAt: true,
      verifiedById: true,
      companyPhone: true,
      companyEmail: true,
      verifications: { orderBy: { submittedAt: 'desc' }, take: 1 },
      verificationHistory: {
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          previousStatus: true,
          newStatus: true,
          reason: true,
          createdAt: true,
          changedBy: { select: { id: true, firstName: true, lastName: true, email: true } }
        }
      }
    }
  });
  if (!company) throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  const { verifications, ...details } = company;
  return { ...details, verification: safeVerification(verifications[0], company.id) };
}

export async function getCompanyVerification(companyId) {
  return findCompany(companyId);
}

export async function changeCompanyVerificationStatus(companyId, actorId, { status, reason }) {
  if (['REJECTED', 'SUSPENDED'].includes(status) && !reason?.trim()) {
    throw new AppError(400, 'VERIFICATION_REASON_REQUIRED', 'A reason is required when rejecting or suspending a company');
  }
  return serializableTransaction(async (tx) => {
    const company = await findCompany(companyId, tx);
    if (!allowedTransitions[company.verificationStatus].includes(status)) {
      throw new AppError(409, 'INVALID_VERIFICATION_TRANSITION', `Cannot change verification status from ${company.verificationStatus} to ${status}`);
    }
    const latestVerification = await tx.companyVerification.findFirst({
      where: { companyId: company.id },
      orderBy: { submittedAt: 'desc' },
      select: { id: true }
    });
    if (status === 'APPROVED' && !latestVerification) {
      throw new AppError(409, 'VERIFICATION_SUBMISSION_REQUIRED', 'A company must submit KYB documents before approval');
    }
    const now = new Date();
    const updated = await tx.company.update({
      where: { id: company.id },
      data: {
        verificationStatus: status,
        verifiedAt: status === 'APPROVED' ? now : null,
        verifiedById: status === 'APPROVED' ? actorId : null
      },
      select: { id: true, displayId: true, name: true, verificationStatus: true, verifiedAt: true, verifiedById: true }
    });
    if (latestVerification) {
      await tx.companyVerification.update({
        where: { id: latestVerification.id },
        data: {
          reviewedAt: status === 'UNDER_REVIEW' ? null : now,
          reviewedById: status === 'UNDER_REVIEW' ? null : actorId,
          rejectionReason: status === 'REJECTED' ? reason.trim() : null
        }
      });
    }
    await tx.companyVerificationHistory.create({
      data: {
        companyId: company.id,
        changedById: actorId,
        previousStatus: company.verificationStatus,
        newStatus: status,
        reason: reason?.trim() || null
      }
    });
    await tx.auditLog.create({
      data: {
        actorId,
        companyId: company.id,
        action: 'company.verification_status_changed',
        entityType: 'Company',
        entityId: company.id,
        metadata: { previousStatus: company.verificationStatus, status, reason: reason?.trim() || null }
      }
    });
    return updated;
  });
}

export async function getCompanyVerificationDocument(companyId, documentType) {
  const field = documentFields[documentType];
  if (!field) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Verification document was not found');
  const company = await prisma.company.findFirst({
    where: { OR: [{ id: companyId }, { displayId: companyId }] },
    select: { id: true, verifications: { orderBy: { submittedAt: 'desc' }, take: 1, select: { [field]: true } } }
  });
  const reference = company?.verifications[0]?.[field];
  if (!reference) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Verification document was not found');
  return openCompanyVerificationDocument(reference);
}
