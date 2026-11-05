import { requestOtp, verifyOtp } from './otp.js';

function sendError(res, err, fallback) {
  const status = err.statusCode || 500;
  if (status >= 500) console.error('[otp]', err);
  return res.status(status).json({
    error: err.expose ? err.message : fallback,
    code: err.code || (status >= 500 ? 'send_failed' : undefined),
  });
}

export async function sendOtpHandler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const result = await requestOtp(req.body?.phone);
    return res.status(200).json(result);
  } catch (err) {
    return sendError(res, err, 'Could not send the OTP. Please try again.');
  }
}

export async function verifyOtpHandler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const result = await verifyOtp(req.body?.phone, req.body?.otp, req.body?.challenge);
    return res.status(200).json(result);
  } catch (err) {
    return sendError(res, err, 'Could not verify the OTP. Please try again.');
  }
}
