import { createHash, randomBytes } from 'node:crypto';
import { prisma } from '../../lib/prisma.js';
import { redis } from '../../lib/redis.js';
import { AppError } from '../../middleware/errorHandler.js';
import { serializableTransaction } from '../../lib/serializableTransaction.js';
import { hashVerificationCode, maskPhone, maskVerificationCode, normalizePhone } from '../../utils/crypto.js';
import { submitVerification } from '../verification/service.js';
import { submitSmsProvider, parseIncomingSmsProvider } from './provider.js';
import { smsIncomingQueue, smsOutgoingQueue } from '../../lib/queues.js';

function reference(prefix) {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const suffix = randomBytes(4).toString('hex').toUpperCase();
  return `${prefix}-${date}-${suffix}`;
}

function hashText(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

export function segmentCount(text) {
  const unicode = /[^\x00-\x7F]/.test(text);
  if (!unicode) return text.length <= 160 ? 1 : Math.ceil(text.length / 153);
  return text.length <= 70 ? 1 : Math.ceil(text.length / 67);
}

function decimalUnits(value) {
  const [whole, fraction = ''] = String(value).split('.');
  return BigInt(whole || '0') * 10000n + BigInt((fraction + '0000').slice(0, 4));
}

function unitsDecimal(units) {
  const sign = units < 0n ? '-' : '';
  const absolute = units < 0n ? -units : units;
  return `${sign}${absolute / 10000n}.${String(absolute % 10000n).padStart(4, '0')}`;
}

function renderTemplate(template, values) {
  return template.replace(/\{(\w+)\}/g, (_match, key) => values[key] ?? '');
}

export async function getGlobalSettings() {
  return prisma.smsGlobalSetting.upsert({
    where: { id: 'global' },
    update: {},
    create: { id: 'global' }
  });
}

export async function updateGlobalSettings(actorId, input) {
  return serializableTransaction(async (tx) => {
    const previous = await getGlobalSettings();
    const updated = await tx.smsGlobalSetting.update({ where: { id: 'global' }, data: input });
    await tx.smsAuditLog.create({
      data: {
        actorId,
        action: 'sms.global_settings.updated',
        scope: 'GLOBAL',
        previousValue: previous,
        newValue: updated,
        reason: input.reason ?? null
      }
    });
    return updated;
  });
}

export async function persistIncomingSms(providerId, rawBody, parsedPayload) {
  const parsed = parseIncomingSmsProvider(parsedPayload);
  if (!parsed) throw new AppError(400, 'INVALID_SMS_PAYLOAD', 'The SMS provider payload is invalid');
  const phone = normalizePhone(parsed.sender);
  if (!phone) throw new AppError(400, 'INVALID_SMS_PAYLOAD', 'The sender phone number is invalid');
  const provider = await prisma.smsProvider.findFirst({ where: { OR: [{ id: providerId }, { code: providerId }], status: 'ACTIVE' } });
  if (!provider) throw new AppError(404, 'SMS_PROVIDER_NOT_FOUND', 'SMS provider not found');
  const global = await getGlobalSettings();
  if (!global.smsVerificationEnabled || !global.smsIncomingProcessingEnabled) {
    return { accepted: true, deduplicated: true };
  }

  try {
    const incoming = await prisma.smsIncomingMessage.create({
      data: {
        providerId: provider.id,
        providerMessageId: parsed.providerMessageId,
        senderPhone: phone,
        receivingNumber: parsed.receivingNumber,
        messageTextHash: hashText(parsed.message),
        payloadHash: hashText(rawBody?.toString('utf8') ?? JSON.stringify(parsedPayload))
      }
    });
    await smsIncomingQueue.add('process-incoming', { incomingId: incoming.id, messageText: parsed.message }, {
      jobId: `incoming:${incoming.id}`,
      attempts: 5,
      backoff: { type: 'exponential', delay: 3000 },
      removeOnComplete: 1000,
      removeOnFail: 5000
    });
  } catch (error) {
    if (error?.code === 'P2002') return { accepted: true, deduplicated: true };
    throw error;
  }
  return { accepted: true, deduplicated: false };
}

async function incrementRedisCounter(key, windowSeconds) {
  if (!redis.isOpen) return null;
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, windowSeconds);
  return count;
}

async function passesRateLimits(global, phone, code) {
  const phoneWindow = await incrementRedisCounter(`sms:phone:${phone}:10m`, global.perPhoneWindowSeconds);
  if (phoneWindow && phoneWindow > global.perPhoneMaxAttempts) return false;
  const phoneDailyKey = `sms:phone:${phone}:24h`;
  const phoneDaily = await incrementRedisCounter(phoneDailyKey, 86400);
  if (phoneDaily && phoneDaily > global.perPhoneDailyMaxAttempts) return false;
  if (code) {
    const codeKey = `sms:code:${hashText(code)}:10m`;
    const codeCount = await incrementRedisCounter(codeKey, global.perCodeWindowSeconds);
    if (codeCount && codeCount > global.perCodeMaxAttempts) return false;
  }
  return true;
}

export async function processIncomingSms(incomingId) {
  const incoming = await prisma.smsIncomingMessage.findUnique({ where: { id: incomingId } });
  if (!incoming || incoming.status !== 'PENDING') return;

  const global = await getGlobalSettings();
  if (!global.smsVerificationEnabled || !global.smsIncomingProcessingEnabled) {
    await prisma.smsIncomingMessage.update({ where: { id: incomingId }, data: { status: 'CANCELLED', processedAt: new Date() } });
    return;
  }

  // Recovery jobs include no message text. Wait for text-aware startup recovery or provider replay.
  await prisma.smsIncomingMessage.update({ where: { id: incomingId }, data: { status: 'PROCESSING' } });
}

export async function processIncomingSmsWithText(incomingId, messageText) {
  const incoming = await prisma.smsIncomingMessage.findUnique({ where: { id: incomingId } });
  if (!incoming || incoming.status !== 'PENDING') return;
  const global = await getGlobalSettings();
  if (!global.smsVerificationEnabled || !global.smsIncomingProcessingEnabled) return;
  const normalized = String(messageText).trim().replace(/\s+/g, ' ');
  const parts = normalized.split(' ');
  let code = parts.length > 1 ? parts.at(-1).replace(/[^a-z0-9]/gi, '').toUpperCase() : null;
  if (!code || parts[0].toUpperCase() !== global.verificationKeyword.toUpperCase()) code = null;

  await prisma.smsIncomingMessage.update({ where: { id: incomingId }, data: { status: 'PROCESSING' } });
  if (!await passesRateLimits(global, incoming.senderPhone, code)) {
    await prisma.smsIncomingMessage.update({ where: { id: incomingId }, data: { status: 'FAILED', processedAt: new Date() } });
    return;
  }

  let item = null;
  if (code) {
    const codeHash = hashVerificationCode(code);
    item = await prisma.item.findUnique({
      where: { verificationCodeHash: codeHash },
      include: {
        batch: { include: { product: { include: { company: true } } } },
        verificationEvents: { where: { eventType: 'VERIFICATION_SUCCEEDED' }, orderBy: { createdAt: 'desc' }, take: 5, select: { createdAt: true } }
      }
    });
  }

  const company = item?.batch?.product?.company ?? null;
  const companySettings = company ? await prisma.smsCompanySetting.findUnique({ where: { companyId: company.id } }) : null;
  if (companySettings?.restrictedByPlatform || companySettings?.smsVerificationEnabled === false) {
    await prisma.smsIncomingMessage.update({ where: { id: incomingId }, data: { status: 'CANCELLED', processedAt: new Date() } });
    return;
  }
  if (company && companySettings?.smsOutgoingEnabled === false) {
    await prisma.smsIncomingMessage.update({ where: { id: incomingId }, data: { status: 'CANCELLED', processedAt: new Date() } });
    return;
  }

  const verificationRequest = await prisma.smsVerificationRequest.create({
    data: {
      reference: reference('VRF'),
      incomingMessageId: incoming.id,
      companyId: company?.id ?? null,
      itemId: item?.id ?? null,
      productId: item?.batch?.product?.id ?? null,
      maskedCode: code ? maskVerificationCode(code) : null,
      maskedPhone: maskPhone(incoming.senderPhone),
      expiresAt: new Date(Date.now() + 10 * 60 * 1000)
    }
  });

  let verificationResult;
  let resultStatus = 'INVALID';
  if (item && code) {
    verificationResult = await submitVerification(item.publicToken, { code }, {
      ip: null,
      userAgent: 'SMS webhook'
    });
    resultStatus = verificationResult.body.result ?? 'UNKNOWN';
  } else {
    verificationResult = { status: 400, body: { result: 'INVALID', message: 'We could not verify this code.' } };
  }

  await prisma.smsVerificationRequest.update({
    where: { id: verificationRequest.id },
    data: { verificationResult: resultStatus, status: 'PROCESSED', processedAt: new Date() }
  });
  await prisma.smsIncomingMessage.update({
    where: { id: incomingId },
    data: { normalizedCode: code ? hashText(code) : null, companyId: company?.id ?? null, status: 'DELIVERED', processedAt: new Date() }
  });

  if (!global.smsOutgoingEnabled) return;
  const template = resultStatus === 'GENUINE' || resultStatus === 'WARNING'
    ? global.responseTemplateValid
    : resultStatus === 'EXPIRED'
      ? global.responseTemplateExpired
      : global.responseTemplateInvalid;
  const productName = item?.batch?.product?.name ?? '';
  const responseText = renderTemplate(template, { productName, reference: verificationRequest.reference });

  const provider = await prisma.smsProvider.findUnique({ where: { id: incoming.providerId } });
  if (!provider) return;
  const outgoing = await prisma.smsOutgoingMessage.create({
    data: {
      verificationRequestId: verificationRequest.id,
      providerId: provider.id,
      companyId: company?.id ?? null,
      recipientPhone: incoming.senderPhone,
      recipientMasked: maskPhone(incoming.senderPhone),
      responseText,
      segments: segmentCount(responseText),
      status: 'QUEUED',
      idempotencyKey: `sms-out:${verificationRequest.reference}`
    }
  });
  await smsOutgoingQueue.add('submit-outgoing', { outgoingId: outgoing.id }, {
    jobId: `outgoing:${outgoing.id}`,
    attempts: 5,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: 1000,
    removeOnFail: 5000
  });
}

export async function processOutgoingSms(outgoingId) {
  const outgoing = await prisma.smsOutgoingMessage.findUnique({
    where: { id: outgoingId },
    include: { provider: true, verificationRequest: true }
  });
  if (!outgoing || ['SUBMITTED', 'DELIVERED', 'FAILED', 'REJECTED', 'CANCELLED'].includes(outgoing.status)) return;

  const global = await getGlobalSettings();
  if (!global.smsVerificationEnabled || !global.smsOutgoingEnabled) {
    await prisma.smsOutgoingMessage.update({ where: { id: outgoingId }, data: { status: 'CANCELLED' } });
    return;
  }
  if (outgoing.verificationRequest.expiresAt < new Date()) {
    await prisma.smsOutgoingMessage.update({ where: { id: outgoingId }, data: { status: 'CANCELLED' } });
    return;
  }
  if (outgoing.companyId) {
    const companySetting = await prisma.smsCompanySetting.findUnique({ where: { companyId: outgoing.companyId } });
    if (companySetting?.restrictedByPlatform || companySetting?.smsVerificationEnabled === false || companySetting?.smsOutgoingEnabled === false) {
      await prisma.smsOutgoingMessage.update({ where: { id: outgoingId }, data: { status: 'CANCELLED' } });
      return;
    }
  }

  const claimed = await prisma.smsOutgoingMessage.updateMany({
    where: { id: outgoingId, status: { in: ['PENDING', 'QUEUED', 'UNKNOWN'] } },
    data: { status: 'PROCESSING' }
  });
  if (claimed.count !== 1) return;

  let submitted;
  try {
    submitted = await submitSmsProvider(outgoing.provider, outgoing);
  } catch (error) {
    await prisma.smsOutgoingMessage.update({
      where: { id: outgoingId },
      data: { status: 'UNKNOWN', providerError: error.message?.slice(0, 512) ?? 'Provider submission failed' }
    });
    return;
  }

  await serializableTransaction(async (tx) => {
    const verified = await tx.smsOutgoingMessage.findUnique({ where: { id: outgoingId } });
    if (verified.status === 'SUBMITTED' || verified.status === 'DELIVERED') return;

    const currentSegments = submitted.segments;
    const recipientPrefix = outgoing.recipientPhone.slice(0, 4);
    const pricing = await tx.smsPricingRule.findFirst({
      where: {
        providerId: outgoing.providerId,
        status: 'ACTIVE',
        effectiveAt: { lte: new Date() },
        OR: [{ destinationPrefix: null }, { destinationPrefix: recipientPrefix }, { destinationPrefix: '' }]
      },
      orderBy: [{ effectiveAt: 'desc' }]
    });
    const providerCostPerSegment = pricing?.providerCostPerSegment ?? '0';
    const sellingPricePerSegment = pricing?.sellingPricePerSegment ?? '0';

    if (outgoing.companyId) {
      const wallet = await tx.smsWallet.findUnique({ where: { companyId: outgoing.companyId } });
      if (!wallet) throw new AppError(402, 'SMS_WALLET_INSUFFICIENT', 'SMS wallet is not funded');
      const charge = decimalUnits(sellingPricePerSegment) * BigInt(currentSegments);
      const balance = decimalUnits(wallet.balance);
      if (balance < charge) throw new AppError(402, 'SMS_WALLET_INSUFFICIENT', 'SMS wallet balance is insufficient');
      const chargeDecimal = unitsDecimal(charge);
      const afterBalance = balance - charge;
      const before = unitsDecimal(balance);
      const after = unitsDecimal(afterBalance);

      await tx.smsWallet.update({
        where: { id: wallet.id },
        data: { balance: after }
      });
      const transactionReference = reference('SMS-TXN');
      const smsTransaction = await tx.smsTransaction.create({
        data: {
          reference: transactionReference,
          verificationRequestId: outgoing.verificationRequestId,
          outgoingSmsId: outgoing.id,
          companyId: outgoing.companyId,
          walletId: wallet.id,
          itemId: outgoing.verificationRequest.itemId,
          productId: outgoing.verificationRequest.productId,
          maskedCode: outgoing.verificationRequest.maskedCode,
          maskedPhone: outgoing.verificationRequest.maskedPhone,
          segments: currentSegments,
          sellingPricePerSegment,
          providerCostPerSegment,
          companyAmount: chargeDecimal,
          providerCostEstimate: (Math.round(Number(providerCostPerSegment) * currentSegments * 10000) / 10000).toString(),
          currency: pricing?.currency ?? 'NGN'
        }
      });
      await tx.smsWalletTransaction.create({
        data: {
          reference: transactionReference,
          walletId: wallet.id,
          type: 'DEBIT',
          amount: chargeDecimal,
          balanceBefore: before,
          balanceAfter: after,
          currency: pricing?.currency ?? 'NGN',
          outgoingSmsId: outgoing.id,
          metadata: { smsTransactionId: smsTransaction.id, verificationReference: outgoing.verificationRequest.reference }
        }
      });
      await tx.smsOutgoingMessage.update({
        where: { id: outgoingId },
        data: { status: 'SUBMITTED', providerMessageId: submitted.providerMessageId, segments: currentSegments, submittedAt: new Date() }
      });
    } else {
      await tx.smsTransaction.create({
        data: {
          reference: reference('SMS-TXN'),
          verificationRequestId: outgoing.verificationRequestId,
          outgoingSmsId: outgoing.id,
          segments: currentSegments,
          sellingPricePerSegment: '0',
          providerCostPerSegment,
          companyAmount: '0',
          providerCostEstimate: (Math.round(Number(providerCostPerSegment) * currentSegments * 10000) / 10000).toString(),
          currency: pricing?.currency ?? 'NGN',
          status: 'COMPLETED'
        }
      });
      await tx.smsOutgoingMessage.update({
        where: { id: outgoingId },
        data: { status: 'SUBMITTED', providerMessageId: submitted.providerMessageId, segments: currentSegments, submittedAt: new Date() }
      });
    }

    await tx.smsProviderExpense.create({
      data: {
        outgoingSmsId: outgoing.id,
        providerId: outgoing.providerId,
        estimatedCost: (Math.round(Number(providerCostPerSegment) * currentSegments * 10000) / 10000).toString(),
        currency: pricing?.currency ?? 'NGN'
      }
    });
  }).catch(async (error) => {
    await prisma.smsOutgoingMessage.update({
      where: { id: outgoingId },
      data: { status: 'FAILED', providerError: error.message?.slice(0, 512) ?? 'SMS financial processing failed' }
    });
  });
}

export async function creditSmsWallet(companyId, amount, currency, providerReference, actorId) {
  if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) throw new AppError(400, 'INVALID_SMS_CREDIT', 'Credit amount must be positive');
  return serializableTransaction(async (tx) => {
    const wallet = await tx.smsWallet.upsert({
      where: { companyId },
      update: {},
      create: { companyId, balance: '0', currency }
    });
    const before = Number(wallet.balance);
    const after = before + Number(amount);
    await tx.smsWallet.update({ where: { id: wallet.id }, data: { balance: after } });
    const walletTransaction = await tx.smsWalletTransaction.create({
      data: {
        reference: reference('SMS-WALLET'),
        walletId: wallet.id,
        type: 'CREDIT',
        amount: Number(amount).toFixed(4),
        balanceBefore: before,
        balanceAfter: after,
        currency,
        providerReference,
        metadata: { actorId }
      }
    });
    return walletTransaction;
  });
}
