import { isValidIndianPhone, normalizePhone } from '../shared/phone.js';

function digioError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.expose = true;
  return err;
}

function digioConfig() {
  const environment = (process.env.DIGIO_ENV || 'sandbox').trim().toLowerCase() === 'production'
    ? 'production'
    : 'sandbox';
  const clientId = (process.env.DIGIO_CLIENT_ID || '').trim();
  const clientSecret = process.env.DIGIO_CLIENT_SECRET || '';
  const template = (process.env.DIGIO_DIGILOCKER_TEMPLATE || '').trim();
  if (!clientId || !clientSecret || !template) {
    throw digioError(500, 'Digio PAN verification is not configured.');
  }
  return {
    environment,
    clientId,
    clientSecret,
    template,
    apiBase: environment === 'production' ? 'https://api.digio.in' : 'https://ext.digio.in:444',
  };
}

export function publicDigioConfig() {
  const { environment } = digioConfig();
  return { environment };
}

function authHeader() {
  const { clientId, clientSecret } = digioConfig();
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

function safeMessage(data, fallback) {
  const secret = process.env.DIGIO_CLIENT_SECRET || '';
  let message = typeof data?.message === 'string' ? data.message.trim() : '';
  if (!message) message = fallback;
  if (secret) message = message.replaceAll(secret, '');
  return message;
}

async function digioRequest(path, options = {}) {
  const { apiBase } = digioConfig();
  const res = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      Authorization: authHeader(),
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(20000),
  });
  const raw = await res.text();
  let data = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = null;
  }
  if (!res.ok || !data) {
    const fallback = res.status === 401
      ? 'Digio rejected the API credentials.'
      : `Digio request failed (${res.status}).`;
    throw digioError(502, safeMessage(data, fallback));
  }
  return data;
}

function normalizePan(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function isPan(value) {
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(normalizePan(value));
}

function collectPans(node, acc, parentKey = '') {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((item) => collectPans(item, acc, parentKey));
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    const inPan = /pan/i.test(key) || /pan/i.test(parentKey);
    if (typeof value === 'string' && inPan && isPan(value)) acc.push(normalizePan(value));
    else if (value && typeof value === 'object') collectPans(value, acc, key);
  }
}

function looksSensitive(text) {
  const compact = String(text || '').replace(/\s/g, '');
  if (compact.length > 180) return true;
  if (/^\d{4,}$/.test(compact)) return true;
  if (/^[A-Z]{5}\d{4}[A-Z]$/.test(compact)) return true;
  return false;
}

function collectReasons(node, acc) {
  if (!node || typeof node !== 'object' || acc.length > 8) return;
  if (Array.isArray(node)) {
    node.forEach((item) => collectReasons(item, acc));
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (typeof value === 'string' && /message|reason|error|desc|remark|status/i.test(key)) {
      const text = value.trim();
      if (text && !looksSensitive(text)) acc.push(text);
    } else if (value && typeof value === 'object') {
      collectReasons(value, acc);
    }
  }
}

function digilockerAction(payload) {
  const actions = Array.isArray(payload?.actions) ? payload.actions : [];
  return actions.find((action) => action?.type === 'digilocker') || actions[0] || null;
}

/** A short reason from Digio, without Aadhaar or PAN values. */
export function explainDigioResult(payload) {
  const action = digilockerAction(payload);
  const status = String(action?.status || payload?.status || '').toLowerCase();
  const reasons = [];
  collectReasons(action?.validation_result, reasons);
  collectReasons(action?.rules_data, reasons);
  collectReasons(action?.error, reasons);
  if (typeof payload?.message === 'string') reasons.unshift(payload.message.trim());
  const reason = reasons.find((text) => text && !/^requested$|^success$|^approved$/i.test(text));
  if (['failed', 'rejected', 'expired', 'skipped'].includes(status)) {
    return reason || `DigiLocker verification ${status}.`;
  }
  if (reason && /fail|invalid|mismatch|denied|error|unable|cancel|not found|expired/i.test(reason)) {
    return reason;
  }
  return '';
}

export function extractVerifiedPan(payload) {
  const action = digilockerAction(payload);
  const status = String(action?.status || payload?.status || '').toLowerCase();
  const pans = [];
  collectPans(action?.details, pans);
  if (pans.length) return pans[0];
  const reason = explainDigioResult(payload);
  if (['failed', 'rejected', 'expired', 'skipped'].includes(status)) {
    throw digioError(400, reason || `DigiLocker verification ${status}.`);
  }
  if (reason) throw digioError(400, reason);
  throw digioError(409, 'DigiLocker verification is not complete yet.');
}

/** Open a DigiLocker request for the phone number already verified in the chat. */
export async function createDigioSession(phone) {
  const identifier = normalizePhone(phone);
  if (!isValidIndianPhone(identifier)) {
    throw digioError(400, 'Enter a valid 10-digit Indian mobile number.');
  }
  const { template, environment } = digioConfig();
  const stamp = Date.now();
  const data = await digioRequest('/client/kyc/v2/request/with_template', {
    method: 'POST',
    body: JSON.stringify({
      customer_identifier: identifier,
      customer_name: 'Customer',
      template_name: template,
      notify_customer: false,
      generate_access_token: true,
      reference_id: `lamf-${identifier}-${stamp}`,
      transaction_id: `lamf-${identifier}-${stamp}`,
    }),
  });
  const requestId = data?.id;
  const accessToken = data?.access_token?.id;
  if (!requestId || !accessToken) {
    throw digioError(502, 'Digio did not return a verification session.');
  }
  return {
    requestId,
    identifier,
    accessToken,
    environment,
  };
}

/** Read the finished DigiLocker request and return only the verified PAN. */
export async function readVerifiedPan(requestId) {
  const id = String(requestId || '').trim();
  if (!/^KID[A-Z0-9]+$/.test(id)) {
    throw digioError(400, 'DigiLocker did not return a verification id.');
  }
  const data = await digioRequest(`/client/kyc/v2/${id}/response`, {
    method: 'POST',
    body: '{}',
  });
  const pan = extractVerifiedPan(data);
  return { pan, requestId: id };
}
