import crypto from 'crypto';
import { isValidIndianPhone, normalizePhone } from '../shared/phone.js';

const SESSION_MS = 2 * 60 * 60 * 1000;
const SSO_LOGIN_URL = 'https://lamf.shriramcredit.in/v1/auth/login/sso';
const FALLBACK_URL = 'https://lamf.shriramcredit.in/?utm_source=aira&utm_medium=chatbot&utm_campaign=aira';

function ssoError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.expose = true;
  return err;
}

function signingKey() {
  const secret = process.env.SSO_SESSION_SECRET || process.env.VF_PASSWORD || '';
  if (!secret) throw ssoError(500, 'Could not start the website login.');
  return secret;
}

function signSession(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', signingKey()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

/** Proof that this phone passed OTP. The website never sees this value. */
export function issueVerifiedSession(phone) {
  const normalized = normalizePhone(phone);
  if (!isValidIndianPhone(normalized)) throw ssoError(400, 'Enter a valid mobile number.');
  return signSession({ phone: normalized, exp: Date.now() + SESSION_MS });
}

function readVerifiedSession(session, phone) {
  if (typeof session !== 'string' || !session.includes('.')) {
    throw ssoError(401, 'Verify your mobile number again.');
  }
  const dot = session.lastIndexOf('.');
  const body = session.slice(0, dot);
  const sig = session.slice(dot + 1);
  const expected = crypto.createHmac('sha256', signingKey()).update(body).digest('base64url');
  const left = Buffer.from(sig);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) {
    throw ssoError(401, 'Verify your mobile number again.');
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    throw ssoError(401, 'Verify your mobile number again.');
  }
  if (payload.phone !== phone || !payload.exp || Date.now() > payload.exp) {
    throw ssoError(401, 'Verify your mobile number again.');
  }
}

/**
 * Provisional encryption until Quicklend shares the key and format.
 * AES-256-GCM, key = SHA-256(SSO_ENCRYPTION_KEY), token = base64url(iv + ciphertext + tag).
 * Plain JSON is { "mobile": "10-digit number" }.
 */
function encryptMobile(mobile) {
  const secret = process.env.SSO_ENCRYPTION_KEY || '';
  if (!secret) return null;
  const key = crypto.createHash('sha256').update(secret, 'utf8').digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify({ mobile }), 'utf8'),
    cipher.final(),
  ]);
  return Buffer.concat([iv, encrypted, cipher.getAuthTag()]).toString('base64url');
}

export function createSsoRedirect({ phone, session }) {
  const normalized = normalizePhone(phone);
  if (!isValidIndianPhone(normalized)) throw ssoError(400, 'Enter a valid mobile number.');
  readVerifiedSession(session, normalized);
  const token = encryptMobile(normalized);
  if (!token) return { redirectUrl: FALLBACK_URL, sso: false };
  const url = new URL(SSO_LOGIN_URL);
  url.searchParams.set('token', token);
  url.searchParams.set('utm_source', 'aira');
  url.searchParams.set('utm_medium', 'chatbot');
  url.searchParams.set('utm_campaign', 'aira');
  return { redirectUrl: url.toString(), sso: true };
}
