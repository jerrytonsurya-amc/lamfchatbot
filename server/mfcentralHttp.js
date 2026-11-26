import { createCasRequest, recordCasResult } from './mfcentral.js';

function sendError(res, err, fallback) {
  const status = err.statusCode || 500;
  if (status >= 500) console.error('[mfc]', err.message);
  return res.status(status).json({
    error: err.expose ? err.message : fallback,
  });
}

function originOf(req) {
  const header = req.headers?.origin;
  return typeof header === 'string' ? header : '';
}

export async function mfcRequestHandler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const session = await createCasRequest({
      phone: req.body?.phone,
      pan: req.body?.pan,
      origin: originOf(req),
    });
    return res.status(200).json(session);
  } catch (err) {
    return sendError(res, err, 'Could not start MF Central.');
  }
}

export async function mfcResultHandler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const result = await recordCasResult({
      phone: req.body?.phone,
      ticket: req.body?.ticket,
      status: req.body?.status,
      reqId: req.body?.reqId,
    });
    return res.status(200).json(result);
  } catch (err) {
    return sendError(res, err, 'Could not record the MF Central result.');
  }
}
