import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const fn = () => vi.fn();
  return {
    prisma: {
      company: { findUnique: fn(), updateMany: fn() },
      companyVerification: { create: fn() },
      companyVerificationHistory: { create: fn() },
      auditLog: { create: fn() }
    },
    storage: {
      uploadCompanyVerificationDocument: fn(),
      deleteCompanyVerificationDocument: fn(),
      openCompanyVerificationDocument: fn()
    }
  };
});

vi.mock('../../src/lib/prisma.js', () => ({ prisma: mocks.prisma }));
vi.mock('../../src/lib/serializableTransaction.js', () => ({
  serializableTransaction: (work) => work(mocks.prisma)
}));
vi.mock('../../src/lib/companyVerificationStorage.js', () => mocks.storage);

const { submitCompanyVerification } = await import('../../src/modules/companies/kybService.js');

const input = {
  cacNumber: 'RC123456',
  companySecretaryName: 'Alex Secretary',
  companySecretaryEmail: 'secretary@example.com'
};
const files = {
  cacCertificate: { buffer: Buffer.from('certificate'), contentType: 'application/pdf', extension: 'pdf' },
  authorizationLetter: { buffer: Buffer.from('authorization'), contentType: 'application/pdf', extension: 'pdf' }
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.company.findUnique.mockResolvedValue({
    id: 'company-1', isActive: true, verificationStatus: 'PENDING'
  });
  mocks.prisma.company.updateMany.mockResolvedValue({ count: 1 });
  mocks.prisma.companyVerification.create.mockImplementation(async ({ data }) => ({
    id: 'verification-1',
    ...data,
    submittedAt: new Date(),
    reviewedAt: null,
    reviewedById: null,
    rejectionReason: null
  }));
  mocks.prisma.companyVerificationHistory.create.mockResolvedValue({});
  mocks.prisma.auditLog.create.mockResolvedValue({});
  let uploadedCount = 0;
  mocks.storage.uploadCompanyVerificationDocument.mockImplementation(async () => {
    uploadedCount += 1;
    return `s3://company-kyb/company-1/document-${uploadedCount}.pdf`;
  });
  mocks.storage.deleteCompanyVerificationDocument.mockResolvedValue(undefined);
});

describe('company KYB submission', () => {
  it('moves a pending company under review and persists private document references', async () => {
    const result = await submitCompanyVerification('company-1', 'user-1', input, files);

    expect(mocks.prisma.company.updateMany).toHaveBeenCalledWith({
      where: { id: 'company-1', isActive: true, verificationStatus: 'PENDING' },
      data: { verificationStatus: 'UNDER_REVIEW' }
    });
    expect(mocks.prisma.companyVerification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        companyId: 'company-1',
        submittedById: 'user-1',
        cacNumber: 'RC123456',
        cacCertificateUrl: 's3://company-kyb/company-1/document-1.pdf',
        authorizationLetterUrl: 's3://company-kyb/company-1/document-2.pdf'
      })
    });
    expect(result.documents.cacCertificate).toBe('/api/v1/platform-admin/companies/company-1/verification/documents/cacCertificate');
    expect(JSON.stringify(result)).not.toContain('s3://');
  });

  it('allows rejected companies to resubmit and cleans uploads if review is already active', async () => {
    mocks.prisma.company.findUnique.mockResolvedValueOnce({
      id: 'company-1', isActive: true, verificationStatus: 'REJECTED'
    });
    await submitCompanyVerification('company-1', 'user-1', input, files);
    expect(mocks.prisma.company.updateMany.mock.calls[0][0].where.verificationStatus).toBe('REJECTED');

    mocks.prisma.company.findUnique.mockResolvedValueOnce({
      id: 'company-1', isActive: true, verificationStatus: 'UNDER_REVIEW'
    });
    await expect(submitCompanyVerification('company-1', 'user-1', input, files))
      .rejects.toMatchObject({ code: 'VERIFICATION_ALREADY_UNDER_REVIEW', status: 409 });
    expect(mocks.storage.deleteCompanyVerificationDocument).toHaveBeenCalledTimes(2);
  });
});
