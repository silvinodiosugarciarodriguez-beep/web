const ALLOWED_CURRENCIES = new Set(['UYU', 'ARS', 'USD', 'BRL', 'MXN', 'CLP', 'COP', 'PEN']);

export interface MpOrderItemInput {
  title: string;
  quantity: number;
  unitPrice: number;
}

export interface MpCreatePreferenceInput {
  orderId: string;
  items: MpOrderItemInput[];
  shippingFee?: number;
  rewardDiscount?: number;
  payer?: {
    name?: string;
    email?: string;
    phone?: string;
    cedula?: string;
  };
}

export function getMercadoPagoToken(): string {
  return (process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim();
}

export function getMercadoPagoCurrency(): string {
  const raw = (process.env.MERCADOPAGO_CURRENCY || 'UYU').trim().toUpperCase();
  return ALLOWED_CURRENCIES.has(raw) ? raw : 'UYU';
}

export function resolveSafeOrigin(headers: Record<string, string | string[] | undefined>): string {
  const pickHeader = (key: string): string => {
    const val = headers[key];
    return Array.isArray(val) ? val[0] || '' : val || '';
  };

  const protoRaw = pickHeader('x-forwarded-proto').split(',')[0].trim().toLowerCase();
  const hostRaw = (pickHeader('x-forwarded-host') || pickHeader('host')).split(',')[0].trim();

  if (hostRaw && /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(hostRaw)) {
    const proto = protoRaw === 'https' || protoRaw === 'http' ? protoRaw : hostRaw.includes('localhost') || hostRaw.startsWith('127.') ? 'http' : 'https';
    return `${proto}://${hostRaw}`;
  }

  const appUrl = (process.env.APP_URL || '').trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    try {
      const parsed = new URL(appUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // ignore invalid APP_URL
    }
  }

  return 'http://localhost:3000';
}

export async function createMercadoPagoPreference(
  body: unknown,
  headers: Record<string, string | string[] | undefined>
): Promise<{ status: number; payload: Record<string, unknown> }> {
  const token = getMercadoPagoToken();
  if (!token) {
    return {
      status: 200,
      payload: {
        ok: false,
        configured: false,
        error: 'El cobro automático con Mercado Pago aún no está activado (falta configurar MERCADOPAGO_ACCESS_TOKEN en el servidor).',
      },
    };
  }

  const data = (body && typeof body === 'object' ? body : {}) as Partial<MpCreatePreferenceInput>;
  const orderId = typeof data.orderId === 'string' ? data.orderId.trim() : '';
  if (!/^[a-zA-Z0-9_-]{3,64}$/.test(orderId)) {
    return { status: 400, payload: { ok: false, configured: true, error: 'Número de pedido inválido.' } };
  }

  if (!Array.isArray(data.items) || data.items.length === 0 || data.items.length > 50) {
    return { status: 400, payload: { ok: false, configured: true, error: 'El pedido debe incluir al menos 1 producto.' } };
  }

  const sanitizedItems: { title: string; quantity: number; unit_price: number; currency_id: string }[] = [];
  const currency = getMercadoPagoCurrency();
  let itemsSubtotal = 0;

  for (const rawItem of data.items) {
    if (!rawItem || typeof rawItem !== 'object') {
      return { status: 400, payload: { ok: false, configured: true, error: 'Formato de producto inválido.' } };
    }
    const title = typeof rawItem.title === 'string' ? rawItem.title.trim().slice(0, 120) : '';
    const quantity = Math.floor(Number(rawItem.quantity));
    const unitPrice = Math.round(Number(rawItem.unitPrice) * 100) / 100;

    if (!title || !Number.isFinite(quantity) || quantity < 1 || quantity > 99) {
      return { status: 400, payload: { ok: false, configured: true, error: 'Cantidad o nombre de producto inválido.' } };
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 1000000) {
      return { status: 400, payload: { ok: false, configured: true, error: 'Precio de producto inválido.' } };
    }

    itemsSubtotal += unitPrice * quantity;
    if (unitPrice > 0) {
      sanitizedItems.push({
        title,
        quantity,
        unit_price: unitPrice,
        currency_id: currency,
      });
    }
  }

  const shippingFee = Number.isFinite(Number(data.shippingFee)) && Number(data.shippingFee) > 0
    ? Math.round(Number(data.shippingFee) * 100) / 100
    : 0;
  const rewardDiscount = Number.isFinite(Number(data.rewardDiscount)) && Number(data.rewardDiscount) > 0
    ? Math.round(Number(data.rewardDiscount) * 100) / 100
    : 0;

  const finalTotal = Math.round(Math.max(0, itemsSubtotal + shippingFee - rewardDiscount) * 100) / 100;
  if (finalTotal <= 0) {
    return { status: 400, payload: { ok: false, configured: true, error: 'El total a cobrar con Mercado Pago debe ser mayor a $0.' } };
  }

  const mpItems =
    rewardDiscount > 0
      ? [
          {
            title: `Pedido Pizzería OZ #${orderId} (incluye descuento Club OZ)`,
            quantity: 1,
            unit_price: finalTotal,
            currency_id: currency,
          },
        ]
      : [
          ...sanitizedItems,
          ...(shippingFee > 0
            ? [
                {
                  title: 'Envío a domicilio Pizzería OZ',
                  quantity: 1,
                  unit_price: shippingFee,
                  currency_id: currency,
                },
              ]
            : []),
        ];

  const origin = resolveSafeOrigin(headers);
  const encodedOrderId = encodeURIComponent(orderId);
  const backUrls = {
    success: `${origin}/?mp_status=approved&order_id=${encodedOrderId}`,
    pending: `${origin}/?mp_status=pending&order_id=${encodedOrderId}`,
    failure: `${origin}/?mp_status=failure&order_id=${encodedOrderId}`,
  };

  const payerName = typeof data.payer?.name === 'string' ? data.payer.name.trim().slice(0, 80) : '';
  const payerEmail = typeof data.payer?.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.payer.email.trim())
    ? data.payer.email.trim().slice(0, 120)
    : undefined;

  const preferenceBody: Record<string, unknown> = {
    items: mpItems,
    external_reference: orderId,
    back_urls: backUrls,
    statement_descriptor: 'PIZZERIA OZ',
    ...(origin.startsWith('https://') ? { auto_return: 'approved' } : {}),
    ...(payerName || payerEmail
      ? {
          payer: {
            ...(payerName ? { name: payerName } : {}),
            ...(payerEmail ? { email: payerEmail } : {}),
          },
        }
      : {}),
  };

  try {
    const mpResponse = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(preferenceBody),
    });

    const mpData = (await mpResponse.json().catch(() => ({}))) as Record<string, any>;
    const isTestToken = token.startsWith('TEST-');

    if (mpResponse.ok && mpData?.init_point) {
      return {
        status: 200,
        payload: {
          ok: true,
          configured: true,
          apiUsed: 'preferences',
          preferenceId: String(mpData.id || ''),
          initPoint: String(isTestToken && mpData.sandbox_init_point ? mpData.sandbox_init_point : mpData.init_point),
          total: finalTotal,
          currency,
        },
      };
    }

    const causeMsg =
      Array.isArray(mpData?.cause) && mpData.cause[0]?.description
        ? String(mpData.cause[0].description)
        : '';
    const prefErrorText = `${causeMsg} ${mpData?.message || ''} ${mpData?.code || ''}`.toLowerCase();

    // If the app was created in Mercado Pago Developers as "Checkout Pro · API de Orders",
    // try the unified Orders API (/v1/orders) automatically before failing.
    if (mpResponse.status === 403 || prefErrorText.includes('unauthorized') || prefErrorText.includes('policy')) {
      const orderItems = mpItems.map((it) => ({
        title: it.title,
        quantity: it.quantity,
        unit_price: Number(it.unit_price).toFixed(2),
      }));
      const orderTotalStr = orderItems
        .reduce((sum, it) => sum + Number(it.unit_price) * it.quantity, 0)
        .toFixed(2);

      const orderBody: Record<string, unknown> = {
        type: 'online',
        processing_mode: 'manual',
        total_amount: orderTotalStr,
        external_reference: orderId,
        items: orderItems,
        config: {
          online: {
            success_url: backUrls.success,
            failure_url: backUrls.failure,
            pending_url: backUrls.pending,
            ...(origin.startsWith('https://') ? { auto_return: 'approved' } : {}),
          },
        },
        ...(payerEmail
          ? {
              payer: {
                email: payerEmail,
              },
            }
          : {}),
      };

      const orderResp = await fetch('https://api.mercadopago.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-Idempotency-Key': `${orderId}-${Date.now()}`,
        },
        body: JSON.stringify(orderBody),
      });

      const orderData = (await orderResp.json().catch(() => ({}))) as Record<string, any>;
      const orderCheckoutUrl =
        orderData?.checkout_url ||
        orderData?.type_response?.checkout_url ||
        orderData?.config?.online?.checkout_url ||
        orderData?.init_point;

      if (orderResp.ok && orderCheckoutUrl) {
        return {
          status: 200,
          payload: {
            ok: true,
            configured: true,
            apiUsed: 'orders',
            preferenceId: String(orderData.id || ''),
            initPoint: String(orderCheckoutUrl),
            total: finalTotal,
            currency,
          },
        };
      }

      const orderErrMsg =
        (Array.isArray(orderData?.errors) && orderData.errors[0]?.message) ||
        (Array.isArray(orderData?.cause) && orderData.cause[0]?.description) ||
        orderData?.message ||
        '';
      const combinedLower = `${prefErrorText} ${String(orderErrMsg).toLowerCase()}`;

      if (combinedLower.includes('unauthorized') || combinedLower.includes('policy')) {
        return {
          status: 403,
          payload: {
            ok: false,
            configured: true,
            policyUnauthorized: true,
            error:
              'Mercado Pago bloqueó temporalmente la autorización de la cuenta (UNAUTHORIZED). Podés elegir "Pagar al recibir (Tarjeta con POS o Efectivo)" para confirmar tu pedido ahora.',
          },
        };
      }
    }

    return {
      status: 502,
      payload: {
        ok: false,
        configured: true,
        error:
          causeMsg ||
          mpData?.message ||
          'Mercado Pago rechazó la creación del cobro. Revisá tu Access Token.',
      },
    };
  } catch {
    return {
      status: 502,
      payload: {
        ok: false,
        configured: true,
        error: 'No se pudo conectar con Mercado Pago en este momento. Intentá nuevamente.',
      },
    };
  }
}

export async function verifyMercadoPagoPayment(params: {
  paymentId?: string;
  orderId?: string;
}): Promise<{ status: number; payload: Record<string, unknown> }> {
  const token = getMercadoPagoToken();
  if (!token) {
    return {
      status: 200,
      payload: {
        ok: false,
        configured: false,
        verified: false,
        error: 'MERCADOPAGO_ACCESS_TOKEN no configurado en el servidor.',
      },
    };
  }

  const paymentId = typeof params.paymentId === 'string' ? params.paymentId.trim() : '';
  const orderId = typeof params.orderId === 'string' ? params.orderId.trim() : '';

  if (paymentId && !/^\d{4,32}$/.test(paymentId)) {
    return { status: 400, payload: { ok: false, configured: true, verified: false, error: 'ID de pago inválido.' } };
  }
  if (orderId && !/^[a-zA-Z0-9_-]{3,64}$/.test(orderId)) {
    return { status: 400, payload: { ok: false, configured: true, verified: false, error: 'ID de pedido inválido.' } };
  }
  if (!paymentId && !orderId) {
    return { status: 400, payload: { ok: false, configured: true, verified: false, error: 'Falta payment_id o order_id.' } };
  }

  try {
    let payment: Record<string, any> | null = null;

    if (paymentId) {
      const resp = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (resp.ok) {
        payment = (await resp.json().catch(() => null)) as Record<string, any> | null;
      }
    } else if (orderId) {
      const resp = await fetch(
        `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(orderId)}&sort=date_created&criteria=desc&limit=5`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (resp.ok) {
        const searchData = (await resp.json().catch(() => null)) as { results?: Record<string, any>[] } | null;
        const results = Array.isArray(searchData?.results) ? searchData.results : [];
        payment = results.find((p) => p?.status === 'approved') || results[0] || null;
      }

      // Fallback check via Orders API (/v1/orders) if not found in /v1/payments/search
      if (!payment) {
        const endDate = new Date();
        const beginDate = new Date(endDate.getTime() - 48 * 60 * 60 * 1000);
        const ordersUrl = `https://api.mercadopago.com/v1/orders?begin_date=${encodeURIComponent(
          beginDate.toISOString()
        )}&end_date=${encodeURIComponent(endDate.toISOString())}&external_reference=${encodeURIComponent(orderId)}`;
        const orderSearchResp = await fetch(ordersUrl, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (orderSearchResp.ok) {
          const orderSearchData = (await orderSearchResp.json().catch(() => null)) as {
            data?: Record<string, any>[];
            results?: Record<string, any>[];
          } | null;
          const orderResults = Array.isArray(orderSearchData?.data)
            ? orderSearchData.data
            : Array.isArray(orderSearchData?.results)
            ? orderSearchData.results
            : [];
          const matchedOrder =
            orderResults.find((o) => o?.status === 'processed') || orderResults[0] || null;
          if (matchedOrder && matchedOrder.id) {
            const firstPayment = matchedOrder?.transactions?.payments?.[0];
            const mappedStatus =
              matchedOrder.status === 'processed'
                ? 'approved'
                : firstPayment?.status || String(matchedOrder.status || 'pending');
            return {
              status: 200,
              payload: {
                ok: true,
                configured: true,
                verified: true,
                paymentId: String(firstPayment?.id || matchedOrder.id),
                status: mappedStatus,
                statusDetail: String(firstPayment?.status_detail || matchedOrder.status_detail || ''),
                transactionAmount: Number(firstPayment?.amount || matchedOrder.total_amount) || 0,
                orderId: String(matchedOrder.external_reference || orderId),
              },
            };
          }
        }
      }
    }

    if (!payment || !payment.id) {
      return {
        status: 200,
        payload: {
          ok: true,
          configured: true,
          verified: false,
          status: 'not_found',
          orderId,
        },
      };
    }

    if (orderId && payment.external_reference && String(payment.external_reference) !== orderId) {
      return {
        status: 403,
        payload: {
          ok: false,
          configured: true,
          verified: false,
          error: 'El pago no corresponde a este pedido.',
        },
      };
    }

    return {
      status: 200,
      payload: {
        ok: true,
        configured: true,
        verified: true,
        paymentId: String(payment.id),
        status: String(payment.status || 'pending'),
        statusDetail: String(payment.status_detail || ''),
        transactionAmount: Number(payment.transaction_amount) || 0,
        orderId: String(payment.external_reference || orderId),
      },
    };
  } catch {
    return {
      status: 502,
      payload: {
        ok: false,
        configured: true,
        verified: false,
        error: 'Error al consultar el estado del pago en Mercado Pago.',
      },
    };
  }
}
