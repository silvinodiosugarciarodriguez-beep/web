import { createMercadoPagoPreference } from '../_lib/mercadopago.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method not allowed' });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }

  const result = await createMercadoPagoPreference(body, req.headers || {});
  res.status(result.status).json(result.payload);
}
