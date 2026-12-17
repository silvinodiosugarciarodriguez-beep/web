import { getMercadoPagoCurrency, getMercadoPagoToken } from '../_lib/mercadopago.js';

export default function handler(_req: any, res: any) {
  const token = getMercadoPagoToken();
  res.status(200).json({
    configured: Boolean(token),
    mode: token ? (token.startsWith('TEST-') ? 'sandbox' : 'production') : 'unconfigured',
    currency: getMercadoPagoCurrency(),
  });
}
