import { describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { verifySmsWebhook, parseIncomingSmsProvider, parseDeliveryReceipt } from '../../src/modules/sms/provider.js';
import { segmentCount } from '../../src/modules/sms/service.js';
import { maskPhone, maskVerificationCode, normalizePhone } from '../../src/utils/crypto.js';

describe('SMS helpers', () => {
  it('normalizes and masks phone numbers', () => {
    expect(normalizePhone('08031234567')).toBe('2348031234567');
    expect(maskPhone('2348031234567')).toBe('2348***4567');
  });

  it('masks verification codes', () => {
    expect(maskVerificationCode('367864333')).toBe('*****4333');
  });

  it('calculates SMS segments', () => {
    expect(segmentCount('short')).toBe(1);
    expect(segmentCount('x'.repeat(161))).toBe(2);
  });

  it('parses provider payload variants', () => {
    expect(parseIncomingSmsProvider({ from: '+2348031234567', text: 'NAORIJO 367864333', id: 'provider-1' })).toEqual({
      sender: '+2348031234567',
      message: 'NAORIJO 367864333',
      providerMessageId: 'provider-1',
      receivingNumber: null
    });
  });

  it('parses delivery receipts', () => {
    expect(parseDeliveryReceipt({ messageId: 'provider-1', status: 'DELIVERED' })).toEqual({
      providerMessageId: 'provider-1',
      status: 'DELIVERED'
    });
  });

  it('verifies HMAC signatures', () => {
    const secret = 'sms-test-secret-at-least-32-characters';
    const body = Buffer.from('{"message":"test"}');
    const signature = createHmac('sha256', secret).update(body).digest('hex');
    expect(verifySmsWebhook(body, `sha256=${signature}`, secret)).toBe(true);
  });
});
