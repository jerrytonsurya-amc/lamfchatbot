import 'dotenv/config';
import crypto from 'node:crypto';
import { encryptMfc, decryptMfc } from '../server/mfcentral.js';

const env = process.env;
const apiBase = env.MFC_API_BASE || 'https://uatservices.mfcentral.com';
const pan = process.argv[2] || 'ABCDE1234F';
const mobile = process.argv[3] || '9999999999';

const b64url = (v) => Buffer.from(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');

function sign(payload) {
  const jwk = JSON.parse(env.MFC_PRIVATE_KEY);
  const key = crypto.createPrivateKey({ key: Array.isArray(jwk.keys) ? jwk.keys[0] : jwk, format: 'jwk' });
  const header = b64url(JSON.stringify({ alg: 'RS256', kid: (jwk.keys?.[0] || jwk).kid, b64: false }));
  const s = crypto.createSign('RSA-SHA256');
  s.update(Buffer.concat([Buffer.from(`${header}.`), Buffer.from(payload)]));
  return `${header}..${b64url(s.sign(key))}`;
}

const tokRes = await fetch(`${apiBase}/oauth/token`, {
  method: 'POST',
  headers: {
    Authorization: `Basic ${Buffer.from(`${env.MFC_CLIENT_ID}:${env.MFC_CLIENT_SECRET}`).toString('base64')}`,
    'Content-Type': 'application/x-www-form-urlencoded',
  },
  body: new URLSearchParams({ username: env.MFC_USERNAME, password: env.MFC_PASSWORD, grant_type: 'password' }),
});
const { access_token: token } = await tokRes.json();
console.log('token', tokRes.status);

const payload = {
  clientRefNo: `sccl${Date.now().toString(36)}`,
  reqId: '',
  pan,
  pekrn: '',
  email: '',
  mobile: `+91${mobile}`,
  fromDate: '01-Jan-2000',
  toDate: '16-Nov-2026',
  redirectUrl: env.MFC_RETURN_URL || 'http://localhost:5173/?mfc=return',
};

for (const path of ['/api/client/V1/casLamfRequest']) {
  payload.clientRefNo = `sccl${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;
  const request = encryptMfc(JSON.stringify(payload), env.MFC_ENCRYPTION_KEY);
  const res = await fetch(`${apiBase}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, ClientId: env.MFC_CLIENT_ID, 'Content-Type': 'application/json' },
    body: JSON.stringify({ request, signature: sign(request) }),
  });
  const text = await res.text();
  let out = text.slice(0, 300);
  try {
    const parsed = JSON.parse(text);
    if (parsed.response) out = decryptMfc(parsed.response, env.MFC_ENCRYPTION_KEY);
  } catch { /* raw */ }
  console.log(path, res.status, out);
  if (process.argv[4] !== 'portal') continue;
  let result;
  try { result = JSON.parse(out); } catch { continue; }
  const portal = 'https://lamf-sdk-uat.mfcentral.com/';
  const packet = encryptMfc(JSON.stringify({
    reqId: String(result.reqId),
    otpRef: result.otpRef,
    clientRefNo: result.clientRefNo,
    userSubjectReference: result.userSubjectReference,
    redirectUrl: payload.redirectUrl,
  }), env.MFC_REDIRECT_KEY);
  const combos = {};
  for (const name of ['data', 'request', 'payload', 'token', 'encData', 'encryptedData', 'q']) {
    combos[name] = `?${name}=${encodeURIComponent(packet)}`;
  }
  for (const [label, query] of Object.entries(combos)) {
    const page = await fetch(portal + query, { redirect: 'manual' });
    const html = await page.text();
    const marks = ['Invalid Session', 'Enter OTP', 'OTP', 'expired', 'secure-auth', 'maskedMobile', 'mobile']
      .filter((m) => html.includes(m));
    console.log(label.padEnd(12), page.status, page.headers.get('location') || '', marks.join(','));
  }
}
