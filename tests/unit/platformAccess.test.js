import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../../src/middleware/errorHandler.js';
import { requirePlatformRole } from '../../src/middleware/platformAccess.js';

describe('requirePlatformRole', () => {
  it.each(['PLATFORM_ADMIN', 'SUPER_ADMIN'])('allows %s', (role) => {
    const next = vi.fn();
    requirePlatformRole('PLATFORM_ADMIN', 'SUPER_ADMIN')({ platformMembership: { role } }, {}, next);
    expect(next).toHaveBeenCalledWith();
  });

  it.each([undefined, 'PLATFORM_SUPPORT', 'PLATFORM_VIEWER'])('rejects role %s', (role) => {
    const next = vi.fn();
    requirePlatformRole('PLATFORM_ADMIN', 'SUPER_ADMIN')({
      platformMembership: role ? { role } : undefined
    }, {}, next);
    expect(next).toHaveBeenCalledWith(expect.any(AppError));
    expect(next.mock.calls[0][0].status).toBe(403);
  });
});
