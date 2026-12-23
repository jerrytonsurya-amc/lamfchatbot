import crypto from 'crypto';
import { isValidIndianPhone, normalizePhone } from '../shared/phone.js';
import { sendOtpSms } from './valuefirst.js';
import { issueVerifiedSession } from './sso.js';

const OTP_LENGTH = 4;
const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const SEND_WINDOW_MS = 15 * 60 * 1000;
const MAX_SENDS = 5;
const MAX_ATTEMPTS = 5;

const sends = new Map();
const attempts = new Map();

function otpError(statusCode, message, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  err.expose = true;
  return err;
}

function providerMessage(err) {
  const secret = process.env.VF_PASSWORD || '';
  let message = String(err?.message || '').trim();
  if (secret) message = message.replaceAll(secret, '');
  return message || 'Could not send the OTP. Please try again.';
}

function signingKey() {
  const secret = process.env.VF_PASSWORD || '';
  if (!secret) throw otpError(500, 'Could not send the OTP. Please try again.', 'send_failed');
  return secret;
}

function hashOtp(phone, otp, nonce) {
  return crypto.createHash('sha256').update(`${phone}:${otp}:${nonce}`).digest('hex');
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', signingKey()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function readChallenge(challenge, phone) {
  if (typeof challenge !== 'string' || !challenge.includes('.')) {
    throw otpError(400, 'Request a new OTP and try again.', 'expired');
  }
  const dot = challenge.lastIndexOf('.');
  const body = challenge.slice(0, dot);
  const sig = challenge.slice(dot + 1);
  const expected = crypto.createHmac('sha256', signingKey()).update(body).digest('base64url');
  const actualBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    throw otpError(400, 'Request a new OTP and try again.', 'expired');
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    throw otpError(400, 'Request a new OTP and try again.', 'expired');
  }

  if (payload.phone !== phone || payload.exp <= Date.now()) {
    throw otpError(400, 'This OTP has expired. Request a new one.', 'expired');
  }
  if (typeof payload.hash !== 'string' || typeof payload.nonce !== 'string') {
    throw otpError(400, 'Request a new OTP and try again.', 'expired');
  }
  return payload;
}

function pruneMap(map, now) {
  if (map.size < 500) return;
  for (const [key, value] of map) {
    const latest = value.timestamps?.[value.timestamps.length - 1] || value.at || 0;
    if (now - latest > SEND_WINDOW_MS) map.delete(key);
  }
}

function assertCanSend(phone) {
  const now = Date.now();
  pruneMap(sends, now);
  const record = sends.get(phone) || { timestamps: [] };
  record.timestamps = record.timestamps.filter((stamp) => now - stamp < SEND_WINDOW_MS);
  const last = record.timestamps[record.timestamps.length - 1];
  if (last && now - last < RESEND_COOLDOWN_MS) {
    const wait = Math.ceil((RESEND_COOLDOWN_MS - (now - last)) / 1000);
    throw otpError(429, `Please wait ${wait}s before requesting another OTP.`, 'rate_limit');
  }
  if (record.timestamps.length >= MAX_SENDS) {
    throw otpError(429, 'Too many OTP requests. Please try again later.', 'rate_limit');
  }
  sends.set(phone, record);
  return record;
}

function generateOtp() {
  return String(crypto.randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, '0');
}

export function normalizeOtpPhone(phone) {
  const normalized = normalizePhone(phone);
  if (!isValidIndianPhone(normalized)) {
    throw otpError(400, 'Enter a valid 10-digit Indian mobile number', 'invalid_phone');
  }
  return normalized;
}

/** Text a one-time code and return a signed challenge the client sends back with the code. */
export async function requestOtp(phone) {
  const normalized = normalizeOtpPhone(phone);
  const record = assertCanSend(normalized);
  const otp = generateOtp();

  try {
    await sendOtpSms(normalized, otp);
  } catch (err) {
    console.error('[otp] ValueFirst send failed:', err.message);
    throw otpError(502, providerMessage(err), 'send_failed');
  }

  record.timestamps.push(Date.now());
  const nonce = crypto.randomBytes(16).toString('hex');
  const challenge = sign({
    phone: normalized,
    hash: hashOtp(normalized, otp, nonce),
    nonce,
    exp: Date.now() + OTP_TTL_MS,
  });
  return { challenge };
}

/** Check the code against the challenge from requestOtp. */
export function verifyOtp(phone, otp, challenge) {
  const normalized = normalizeOtpPhone(phone);
  const code = String(otp || '').replace(/\D/g, '');
  if (code.length !== OTP_LENGTH) {
    throw otpError(400, 'Enter the 4-digit OTP.', 'invalid_otp');
  }

  const payload = readChallenge(challenge, normalized);
  const used = attempts.get(challenge) || 0;
  if (used >= MAX_ATTEMPTS) {
    throw otpError(429, 'Too many incorrect attempts. Request a new OTP.', 'locked');
  }
  attempts.set(challenge, used + 1);

  const actual = Buffer.from(hashOtp(normalized, code, payload.nonce));
  const expected = Buffer.from(payload.hash);
  const matches = actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  if (!matches) {
    throw otpError(400, 'Incorrect OTP. Please try again.', 'mismatch');
  }

  attempts.delete(challenge);
  return { ok: true, session: issueVerifiedSession(normalized) };
}
