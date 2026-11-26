import 'dotenv/config';
import crypto from 'node:crypto';
import { encryptMfc, decryptMfc } from '../server/mfcentral.js';

const env = process.env;
const apiBase = env.MFC_API_BASE || 'https://uatservices.mfcentral.com';
const [reqId, clientRefNo, pan, mobileDigits] = process.argv.slice(2);
if (!reqId || !clientRefNo || !pan || !mobileDigits) {
  console.log('Usage: node scripts/mfc-after.mjs <reqId> <clientRefNo> <PAN> <mobile>');
  process.exit(1);
}
const mobile = `+91${mobileDigits}`;

const b64url = (v) => Buffer.from(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
function sign(payload) {
  const parsed = JSON.parse(env.MFC_PRIVATE_KEY);
  const jwk = Array.isArray(parsed.keys) ? parsed.keys[0] : parsed;
  const header = b64url(JSON.stringify({ alg: 'RS256', kid: jwk.kid, b64: false }));
  const s = crypto.createSign('RSA-SHA256');
  s.update(Buffer.concat([Buffer.from(`${header}.`), Buffer.from(payload)]));
  return `${header}..${b64url(s.sign(crypto.createPrivateKey({ key: jwk, format: 'jwk' })))}`;
}

const tok = await (await fetch(`${apiBase}/oauth/token`, {
  method: 'POST',
  headers: {
    Authorization: `Basic ${Buffer.from(`${env.MFC_CLIENT_ID}:${env.MFC_CLIENT_SECRET}`).toString('base64')}`,
    'Content-Type': 'application/x-www-form-urlencoded',
  },
  body: new URLSearchParams({ username: env.MFC_USERNAME, password: env.MFC_PASSWORD, grant_type: 'password' }),
})).json();

async function call(label, path, payload) {
  const request = encryptMfc(JSON.stringify(payload), env.MFC_ENCRYPTION_KEY);
  const res = await fetch(`${apiBase}/api/client/V1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tok.access_token}`, ClientId: env.MFC_CLIENT_ID, 'Content-Type': 'application/json' },
    body: JSON.stringify({ request, signature: sign(request) }),
  });
  const text = await res.text();
  let out = text;
  try {
    const parsed = JSON.parse(text);
    if (parsed.response) {
      out = parsed.response.trim().startsWith('{') ? parsed.response : decryptMfc(parsed.response, env.MFC_ENCRYPTION_KEY);
    }
  } catch { /* raw */ }
  console.log(`${label.padEnd(34)} ${res.status} ${out.slice(0, 600)}`);
}

const base = { pan, pekrn: '', email: '', mobile, fromDate: '01-Jan-2000', toDate: '16-Nov-2026', redirectUrl: 'http://localhost:5173/?mfc=return' };
await call('validateQRCode (no qr)', 'validateQRCode', { clientRefNo, reqId });
await call('validateQRCode (empty qr)', 'validateQRCode', { clientRefNo, reqId, qrCode: '' });
await call('casLamfRequest (same ref + reqId)', 'casLamfRequest', { ...base, clientRefNo, reqId });
await call('newCasRequest (same ref + reqId)', 'newCasRequest', { ...base, clientRefNo, reqId });
