import Joi from 'joi';
import { validate } from '../../lib/validate.js';
import { verifySmsWebhook, parseDeliveryReceipt } from './provider.js';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../middleware/errorHandler.js';
import { serializableTransaction } from '../../lib/serializableTransaction.js';
import { getGlobalSettings, updateGlobalSettings, persistIncomingSms, creditSmsWallet } from './service.js';
import { smsIncomingQueue, smsOutgoingQueue, smsDeliveryQueue } from '../../lib/queues.js';

const companySettingsSchema = Joi.object({
  smsVerificationEnabled: Joi.boolean().optional(),
  smsOutgoingEnabled: Joi.boolean().optional()
}).required();

const globalSettingsSchema = Joi.object({
  smsVerificationEnabled: Joi.boolean().optional(),
  smsIncomingProcessingEnabled: Joi.boolean().optional(),
  smsOutgoingEnabled: Joi.boolean().optional(),
  verificationKeyword: Joi.string().trim().min(1).max(32).optional(),
  perPhoneWindowSeconds: Joi.number().integer().min(60).optional(),
  perPhoneMaxAttempts: Joi.number().integer().min(1).optional(),
  perPhoneDailyMaxAttempts: Joi.number().integer().min(1).optional(),
  perCodeWindowSeconds: Joi.number().integer().min(60).optional(),
  perCodeMaxAttempts: Joi.number().integer().min(1).optional(),
  responseTemplateValid: Joi.string().max(480).optional(),
  responseTemplateInvalid: Joi.string().max(480).optional(),
  responseTemplateExpired: Joi.string().max(480).optional(),
  reason: Joi.string().trim().max(500).optional()
}).required();

const providerSchema = Joi.object({
  code: Joi.string().trim().min(1).max(32).required(),
  name: Joi.string().trim().min(1).max(120).required(),
  adapterType: Joi.string().trim().min(1).max(32).required(),
  status: Joi.string().valid('ACTIVE', 'INACTIVE', 'SUSPENDED').optional(),
  apiUrl: Joi.string().uri().allow('').optional(),
  senderId: Joi.string().trim().max(32).allow('').optional(),
  receivingNumber: Joi.string().trim().max(32).allow('').optional(),
  webhookSecret: Joi.string().min(32).allow('').optional()
}).required();

const providerUpdateSchema = providerSchema.fork(['code', 'name', 'adapterType'], (schema) => schema.optional());

const pricingSchema = Joi.object({
  providerId: Joi.string().required(),
  destinationPrefix: Joi.string().allow('').optional(),
  providerCostPerSegment: Joi.number().min(0).required(),
  sellingPricePerSegment: Joi.number().min(0).required(),
  currency: Joi.string().trim().length(3).required(),
  effectiveAt: Joi.date().optional(),
  status: Joi.string().valid('ACTIVE', 'INACTIVE').optional()
}).required();

function rawBuffer(req) {
  return Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body));
}

export async function receiveIncomingSms(req, res, next) {
  try {
    const provider = await prisma.smsProvider.findFirst({
      where: { OR: [{ id: req.params.providerId }, { code: req.params.providerId }], status: 'ACTIVE' }
    });
    if (!provider) throw new AppError(404, 'SMS_PROVIDER_NOT_FOUND', 'SMS provider not found');
    const raw = rawBuffer(req);
    if (provider.webhookSecret && !verifySmsWebhook(raw, req.get('x-sms-signature'), provider.webhookSecret)) {
      throw new AppError(401, 'INVALID_SMS_SIGNATURE', 'SMS webhook signature is invalid');
    }
    const payload = raw.length ? JSON.parse(raw.toString('utf8')) : null;
    if (!payload || typeof payload !== 'object') throw new AppError(400, 'INVALID_SMS_PAYLOAD', 'The SMS provider payload is invalid');
    const result = await persistIncomingSms(provider.id, raw, payload);
    res.status(202).json({ accepted: true, deduplicated: result.deduplicated });
  } catch (error) { next(error); }
}

export async function receiveDeliveryReceipt(req, res, next) {
  try {
    const raw = rawBuffer(req);
    const parsed = JSON.parse(raw.toString('utf8'));
    const receipt = parseDeliveryReceipt(parsed);
    if (!receipt) throw new AppError(400, 'INVALID_SMS_DELIVERY_RECEIPT', 'Delivery receipt is invalid');
    const outgoing = await prisma.smsOutgoingMessage.findFirst({ where: { providerMessageId: receipt.providerMessageId } });
    if (!outgoing) return res.status(202).json({ accepted: true });
    if (['DELIVERED', 'FAILED', 'REJECTED'].includes(outgoing.status)) return res.status(202).json({ accepted: true });
    const delivered = ['DELIVERED', 'DELIVERY_SUCCESS', 'SUCCESS'].includes(receipt.status);
    const failed = ['FAILED', 'REJECTED', 'UNDELIVERABLE'].includes(receipt.status);
    await prisma.smsOutgoingMessage.update({
      where: { id: outgoing.id },
      data: delivered
        ? { status: 'DELIVERED', deliveredAt: new Date() }
        : failed
          ? { status: 'FAILED', failedAt: new Date(), providerError: receipt.status }
          : { status: 'UNKNOWN' }
    });
    res.status(202).json({ accepted: true });
  } catch (error) { next(error); }
}

export async function getCompanySmsSettings(req, res, next) {
  try {
    const settings = await prisma.smsCompanySetting.upsert({
      where: { companyId: req.companyMembership.companyId },
      update: {},
      create: { companyId: req.companyMembership.companyId }
    });
    res.json({ settings });
  } catch (error) { next(error); }
}

export async function updateCompanySmsSettings(req, res, next) {
  try {
    const input = validate(companySettingsSchema, req.body);
    const companyId = req.companyMembership.companyId;
    const previous = await prisma.smsCompanySetting.findUnique({ where: { companyId } });
    const settings = await serializableTransaction(async (tx) => {
      if (previous?.restrictedByPlatform) {
        throw new AppError(403, 'SMS_PLATFORM_RESTRICTED', 'Platform restrictions cannot be overridden');
      }
      const updated = await tx.smsCompanySetting.upsert({
        where: { companyId },
        update: input,
        create: { companyId, ...input }
      });
      await tx.smsAuditLog.create({
        data: { actorId: req.auth.user.id, companyId, action: 'sms.company_settings.updated', scope: 'COMPANY', previousValue: previous, newValue: updated }
      });
      return updated;
    });
    res.json({ settings });
  } catch (error) { next(error); }
}

export async function getCompanySmsWallet(req, res, next) {
  try {
    const wallet = await prisma.smsWallet.upsert({
      where: { companyId: req.companyMembership.companyId },
      update: {},
      create: { companyId: req.companyMembership.companyId }
    });
    res.json({ wallet });
  } catch (error) { next(error); }
}

export async function listCompanySmsWalletTransactions(req, res, next) {
  try {
    const transactions = await prisma.smsWalletTransaction.findMany({
      where: { wallet: { companyId: req.companyMembership.companyId } },
      orderBy: { createdAt: 'desc' },
      take: 100
    });
    res.json({ transactions });
  } catch (error) { next(error); }
}

export async function listCompanySmsTransactions(req, res, next) {
  try {
    const transactions = await prisma.smsTransaction.findMany({
      where: { companyId: req.companyMembership.companyId },
      orderBy: { createdAt: 'desc' },
      take: 100
    });
    res.json({ transactions });
  } catch (error) { next(error); }
}

export async function getCompanySmsTransaction(req, res, next) {
  try {
    const transaction = await prisma.smsTransaction.findFirst({
      where: { id: req.params.transactionId, companyId: req.companyMembership.companyId },
      include: { verificationRequest: true, outgoingSms: true }
    });
    if (!transaction) throw new AppError(404, 'NOT_FOUND', 'SMS transaction not found');
    res.json({ transaction });
  } catch (error) { next(error); }
}

export async function topUpCompanySmsWallet(req, res, next) {
  try {
    const input = validate(Joi.object({ amount: Joi.number().positive().required(), currency: Joi.string().length(3).required(), providerReference: Joi.string().required() }).required(), req.body);
    const transaction = await creditSmsWallet(req.companyMembership.companyId, input.amount, input.currency, input.providerReference, req.auth.user.id);
    res.status(201).json({ transaction });
  } catch (error) { next(error); }
}

export async function getAdminSmsSettings(_req, res, next) {
  try { res.json({ settings: await getGlobalSettings() }); }
  catch (error) { next(error); }
}

export async function updateAdminSmsSettings(req, res, next) {
  try {
    const input = validate(globalSettingsSchema, req.body);
    res.json({ settings: await updateGlobalSettings(req.auth.user.id, input) });
  } catch (error) { next(error); }
}

export async function listSmsProviders(_req, res, next) {
  try { res.json({ providers: await prisma.smsProvider.findMany({ orderBy: { createdAt: 'desc' } }) }); }
  catch (error) { next(error); }
}

export async function createSmsProvider(req, res, next) {
  try {
    const input = validate(providerSchema, req.body);
    res.status(201).json({ provider: await prisma.smsProvider.create({ data: input }) });
  } catch (error) { next(error); }
}

export async function updateSmsProvider(req, res, next) {
  try {
    const input = validate(providerUpdateSchema, req.body);
    res.json({ provider: await prisma.smsProvider.update({ where: { id: req.params.providerId }, data: input }) });
  } catch (error) { next(error); }
}

export async function listSmsPricing(_req, res, next) {
  try { res.json({ pricing: await prisma.smsPricingRule.findMany({ include: { provider: true }, orderBy: { effectiveAt: 'desc' } }) }); }
  catch (error) { next(error); }
}

export async function createSmsPricing(req, res, next) {
  try {
    const input = validate(pricingSchema, req.body);
    res.status(201).json({ pricing: await prisma.smsPricingRule.create({
      data: { ...input, providerCostPerSegment: String(input.providerCostPerSegment), sellingPricePerSegment: String(input.sellingPricePerSegment), effectiveAt: input.effectiveAt ? new Date(input.effectiveAt) : new Date() }
    }) });
  } catch (error) { next(error); }
}

export async function listAdminSmsTransactions(_req, res, next) {
  try { res.json({ transactions: await prisma.smsTransaction.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }) }); }
  catch (error) { next(error); }
}

export async function getAdminSmsTransaction(req, res, next) {
  try {
    const transaction = await prisma.smsTransaction.findUnique({
      where: { id: req.params.transactionId },
      include: { verificationRequest: true, outgoingSms: true, wallet: true, company: true }
    });
    if (!transaction) throw new AppError(404, 'NOT_FOUND', 'SMS transaction not found');
    res.json({ transaction });
  } catch (error) { next(error); }
}

export async function smsProfitabilityOverview(_req, res, next) {
  try {
    const transactions = await prisma.smsTransaction.findMany({ include: { outgoingSms: { include: { provider: true } } } });
    const expenses = await prisma.smsProviderExpense.findMany({ include: { outgoingSms: true } });
    const revenue = transactions.reduce((sum, tx) => sum + Number(tx.companyAmount), 0);
    const providerExpense = expenses.reduce((sum, tx) => sum + Number(tx.actualCost ?? tx.estimatedCost), 0);
    res.json({ overview: { revenue, providerExpense, grossProfit: revenue - providerExpense, outgoingSms: transactions.length, unallocatedExpense: expenses.filter((tx) => tx.outgoingSms?.companyId == null).reduce((sum, tx) => sum + Number(tx.actualCost ?? tx.estimatedCost), 0) } });
  } catch (error) { next(error); }
}

export async function smsProfitabilityCompanies(_req, res, next) {
  try {
    const transactions = await prisma.smsTransaction.findMany({ where: { companyId: { not: null } }, include: { company: true } });
    const grouped = new Map();
    for (const tx of transactions) {
      const key = tx.companyId;
      if (!grouped.has(key)) grouped.set(key, { companyId: key, companyName: tx.company?.name, revenue: 0, segments: 0, outgoingSms: 0 });
      const group = grouped.get(key);
      group.revenue += Number(tx.companyAmount);
      group.segments += tx.segments;
      group.outgoingSms += 1;
    }
    res.json({ companies: [...grouped.values()] });
  } catch (error) { next(error); }
}

export async function smsProfitabilityProviders(_req, res, next) {
  try {
    const expenses = await prisma.smsProviderExpense.findMany({ include: { provider: true } });
    const grouped = new Map();
    for (const expense of expenses) {
      const key = expense.providerId;
      if (!grouped.has(key)) grouped.set(key, { providerId: key, providerName: expense.provider.name, providerExpense: 0, outgoingSms: 0 });
      const group = grouped.get(key);
      group.providerExpense += Number(expense.actualCost ?? expense.estimatedCost);
      group.outgoingSms += 1;
    }
    res.json({ providers: [...grouped.values()] });
  } catch (error) { next(error); }
}

export async function listSmsProviderExpenses(_req, res, next) {
  try { res.json({ expenses: await prisma.smsProviderExpense.findMany({ include: { provider: true }, orderBy: { createdAt: 'desc' }, take: 200 }) }); }
  catch (error) { next(error); }
}

export async function listSmsQueues(_req, res, next) {
  try {
    const [incoming, outgoing, delivery] = await Promise.all([
      smsIncomingQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
      smsOutgoingQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
      smsDeliveryQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed')
    ]);
    res.json({ queues: { incoming, outgoing, delivery } });
  } catch (error) { next(error); }
}

export async function listSmsAuditLogs(_req, res, next) {
  try { res.json({ logs: await prisma.smsAuditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }) }); }
  catch (error) { next(error); }
}
