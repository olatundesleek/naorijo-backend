import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';

export function verifySmsWebhook(rawBody, signatureHeader, secret) {
  if (!rawBody || !signatureHeader || !secret) return false;
  const actual = createHmac('sha256', secret).update(rawBody).digest('hex');
  const supplied = String(signatureHeader).replace(/^sha256=/i, '').trim();
  if (supplied.length !== actual.length) return false;
  try {
    return timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(actual, 'hex'));
  } catch {
    return false;
  }
}

export function parseIncomingSmsProvider(payload) {
  const sender = payload.sender ?? payload.from ?? payload.senderPhone ?? payload.phoneNumber;
  const message = payload.message ?? payload.text ?? payload.body;
  const providerMessageId = payload.messageId ?? payload.id ?? payload.providerMessageId ?? payload.MessageId;
  const receivingNumber = payload.to ?? payload.receiver ?? payload.receivingNumber ?? payload.destination;
  if (!sender || !message || !providerMessageId) return null;
  return { sender: String(sender), message: String(message), providerMessageId: String(providerMessageId), receivingNumber: receivingNumber ? String(receivingNumber) : null };
}

export function parseDeliveryReceipt(payload) {
  const providerMessageId = payload.messageId ?? payload.id ?? payload.providerMessageId ?? payload.MessageId;
  const status = payload.status ?? payload.deliveryStatus;
  if (!providerMessageId || !status) return null;
  return { providerMessageId: String(providerMessageId), status: String(status).toUpperCase() };
}

export async function submitSmsProvider(provider, outgoing) {
  const apiUrl = provider.apiUrl || env.SMS_PROVIDER_API_URL;
  const apiKey = env.SMS_PROVIDER_API_KEY;
  if (!apiUrl) throw new Error('SMS provider API URL is not configured');
  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(provider.config?.apiKeyHeader && apiKey ? { [provider.config.apiKeyHeader]: apiKey } : {}),
      ...(provider.config?.authorization ? { Authorization: provider.config.authorization } : {})
    },
    body: JSON.stringify({
      to: outgoing.recipientPhone,
      from: provider.senderId ?? undefined,
      message: outgoing.responseText,
      idempotencyKey: outgoing.idempotencyKey
    }),
    signal: AbortSignal.timeout(15000)
  });
  const body = await response.text();
  let parsed = {};
  try { parsed = body ? JSON.parse(body) : {}; } catch { parsed = { text: body }; }
  if (!response.ok) throw new Error(`SMS provider returned HTTP ${response.status}`);
  const providerMessageId = parsed.messageId ?? parsed.id ?? parsed.providerMessageId ?? parsed.MessageId ?? outgoing.idempotencyKey;
  const segments = Number(parsed.segments ?? outgoing.segments);
  return { providerMessageId: String(providerMessageId), segments: Number.isInteger(segments) && segments > 0 ? segments : outgoing.segments };
}
