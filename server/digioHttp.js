import { createDigioSession, publicDigioConfig, readVerifiedPan } from './digio.js';

function sendError(res, err, fallback) {
  const status = err.statusCode || 500;
  if (status >= 500) console.error('[digio]', err.message);
  return res.status(status).json({
    error: err.expose ? err.message : fallback,
    code: err.code,
  });
}

export function digioConfigHandler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    return res.status(200).json(publicDigioConfig());
  } catch (err) {
    return sendError(res, err, 'Digio PAN verification is not configured.');
  }
}

export async function digioSessionHandler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const session = await createDigioSession(req.body?.phone);
    return res.status(200).json(session);
  } catch (err) {
    return sendError(res, err, 'Could not start DigiLocker verification.');
  }
}

export async function digioResultHandler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const result = await readVerifiedPan(req.body?.requestId);
    return res.status(200).json(result);
  } catch (err) {
    return sendError(res, err, 'Could not read the verified PAN.');
  }
}
