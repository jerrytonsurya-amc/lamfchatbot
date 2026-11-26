import 'dotenv/config';
import crypto from 'node:crypto';
import { encryptMfc, decryptMfc } from '../server/mfcentral.js';

const env = process.env;
const apiBase = env.MFC_API_BASE || 'https://uatservices.mfcentral.com';
const portal = 'https://lamf-sdk-uat.mfcentral.com';
const pan = process.argv[2] || 'BKHPR6018P';
const mobile = `+91${process.argv[3] || '9786191066'}`;
const redirectUrl = process.argv[4] || 'http://localhost:5173/';

const b64url = (v) => Buffer.from(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');

function sign(payload) {
  const parsed = JSON.parse(env.MFC_PRIVATE_KEY);
  const jwk = Array.isArray(parsed.keys) ? parsed.keys[0] : parsed;
  const key = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  const header = b64url(JSON.stringify({ alg: 'RS256', kid: jwk.kid, b64: false }));
  const s = crypto.createSign('RSA-SHA256');
  s.update(Buffer.concat([Buffer.from(`${header}.`), Buffer.from(payload)]));
  return `${header}..${b64url(s.sign(key))}`;
}

function launchData(packet) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(env.MFC_REDIRECT_KEY, 'utf8'), iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(packet), 'utf8'), cipher.final()]);
  return `${iv.toString('hex')}:${ct.toString('hex')}`;
}

const tokRes = await fetch(`${apiBase}/oauth/token`, {
  method: 'POST',
  headers: {
    Authorization: `Basic ${Buffer.from(`${env.MFC_CLIENT_ID}:${env.MFC_CLIENT_SECRET}`).toString('base64')}`,
    'Content-Type': 'application/x-www-form-urlencoded',
  },
  body: new URLSearchParams({ username: env.MFC_USERNAME, password: env.MFC_PASSWORD, grant_type: 'password' }),
});
const tok = await tokRes.json();
console.log('access_token length', tok.access_token?.length, 'keys', Object.keys(tok).join(','));

const payload = {
  clientRefNo: `sccl${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`,
  reqId: '',
  pan,
  pekrn: '',
  email: '',
  mobile,
  fromDate: '01-Jan-2000',
  toDate: '16-Nov-2026',
  redirectUrl,
};
const request = encryptMfc(JSON.stringify(payload), env.MFC_ENCRYPTION_KEY);
const res = await fetch(`${apiBase}/api/client/V1/casLamfRequest`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${tok.access_token}`, ClientId: env.MFC_CLIENT_ID, 'Content-Type': 'application/json' },
  body: JSON.stringify({ request, signature: sign(request) }),
});
const body = JSON.parse(await res.text());
const result = body.response ? JSON.parse(decryptMfc(body.response, env.MFC_ENCRYPTION_KEY)) : body;
console.log('casLamfRequest', res.status, result);

const packet = {
  redirectUrl,
  mobile,
  pan,
  pekrn: '',
  email: '',
  clientRefNo: result.clientRefNo,
  reqId: result.reqId,
  otpRef: result.otpRef,
  userSubjectReference: result.userSubjectReference || '',
  token: tok.access_token,
};
const url = `${portal}/api/auth/start?data=${encodeURIComponent(launchData(packet))}`;
const start = await fetch(url, { redirect: 'manual' });
console.log('auth/start', start.status, start.headers.get('location'));
console.log('set-cookie', (start.headers.getSetCookie?.() || []).map((c) => c.split('=')[0]).join(','));
const cookie = start.headers.getSetCookie?.().map((c) => c.split(';')[0]).join('; ') || '';
const check = await fetch(`${portal}/api/auth/check-session`, { headers: { cookie } });
console.log('check-session', check.status, await check.text());
const page = await fetch(`${portal}/`, { headers: { cookie }, redirect: 'manual' });
const html = await page.text();
console.log('landing', page.status, ['Invalid Session', 'OTP', 'otp', 'XXXX', '6-digit'].filter((m) => html.includes(m)).join(','));
console.log((html.match(/[^"]{0,80}(OTP|XXXX)[^"]{0,120}/g) || []).slice(0, 6).join('\n'));
console.log('\nOpen in a browser:\n' + url);
