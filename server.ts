import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  createMercadoPagoPreference,
  getMercadoPagoCurrency,
  getMercadoPagoToken,
  verifyMercadoPagoPayment,
} from './api/_lib/mercadopago.js';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/mercadopago/status', (_req, res) => {
    const token = getMercadoPagoToken();
    res.json({
      configured: Boolean(token),
      mode: token ? (token.startsWith('TEST-') ? 'sandbox' : 'production') : 'unconfigured',
      currency: getMercadoPagoCurrency(),
    });
  });

  app.post('/api/mercadopago/create-preference', async (req, res) => {
    const result = await createMercadoPagoPreference(req.body, req.headers);
    res.status(result.status).json(result.payload);
  });

  app.get('/api/mercadopago/verify-payment', async (req, res) => {
    const paymentId = typeof req.query.payment_id === 'string' ? req.query.payment_id : '';
    const orderId = typeof req.query.order_id === 'string' ? req.query.order_id : '';
    const result = await verifyMercadoPagoPayment({ paymentId, orderId });
    res.status(result.status).json(result.payload);
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer();
