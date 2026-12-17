import { verifyMercadoPagoPayment } from '../_lib/mercadopago.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Method not allowed' });
    return;
  }

  const paymentId = typeof req.query?.payment_id === 'string' ? req.query.payment_id : '';
  const orderId = typeof req.query?.order_id === 'string' ? req.query.order_id : '';

  const result = await verifyMercadoPagoPayment({ paymentId, orderId });
  res.status(result.status).json(result.payload);
}
