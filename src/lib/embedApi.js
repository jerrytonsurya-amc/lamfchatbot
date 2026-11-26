import { getClientDateTime } from './datetime.js';

export function getEmbedApiBase() {
  if (typeof window === 'undefined') return '';
  return window.LAMF_CHATBOT_API_BASE || window.location.origin;
}

export async function sendEmbedChatMessage(message, history = [], phoneNumber = null) {
  const apiBase = getEmbedApiBase().replace(/\/$/, '');
  const payload = {
    message,
    history,
    currentDateTime: getClientDateTime(),
  };
  if (phoneNumber) {
    payload.phoneNumber = phoneNumber;
  }
  const res = await fetch(`${apiBase}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.details || err.error || 'Failed to get response');
  }

  return res.json();
}

async function postOtp(path, body, fallback) {
  const apiBase = getEmbedApiBase().replace(/\/$/, '');
  let res;
  try {
    res = await fetch(`${apiBase}/api/otp/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(fallback);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || fallback);
  }
  return data;
}

export function requestPhoneOtp(phone) {
  return postOtp('send', { phone }, 'Could not send the OTP. Please try again.');
}

export function verifyPhoneOtp(phone, otp, challenge) {
  return postOtp('verify', { phone, otp, challenge }, 'Could not verify the OTP. Please try again.');
}

async function postMfc(path, body, fallback) {
  const apiBase = getEmbedApiBase().replace(/\/$/, '');
  let res;
  try {
    res = await fetch(`${apiBase}/api/mfc/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(fallback);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || fallback);
  return data;
}

export function requestMfCas(phone, pan) {
  return postMfc('request', { phone, pan }, 'Could not open MF Central. Please try again.');
}

export function reportMfResult(phone, ticket, status, reqId) {
  return postMfc('result', { phone, ticket, status, reqId }, 'Could not record the MF Central result.');
}
