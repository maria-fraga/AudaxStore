// server.js — o servidor Express: recebe pedidos do site e avisos dos gateways de pagamento.
const express = require('express');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config();

const db = require('./db');
const { createCheckout, FRETE_CENTS, FRETE_GRATIS_ACIMA } = require('./checkout');

const app = express();
const SITE_URL = (process.env.SITE_URL || 'http://localhost:3000').replace(/\/$/, '');
const MP_TOKEN = process.env.MERCADO_PAGO_ACCESS_TOKEN || '';

// MODO DEMONSTRAÇÃO (portfólio): pagamento simulado, nenhum gateway real é chamado.
const DEMO = process.env.DEMO_MODE === 'true';
// Na demo, se não houver ADMIN_TOKEN, o painel usa a senha pública "demo" (os dados são fictícios).
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || (DEMO ? 'demo' : '');

let stripe = null;
if (process.env.STRIPE_SECRET_KEY) {
  stripe = new (require('stripe'))(process.env.STRIPE_SECRET_KEY);
}

// ---------------------------------------------------------------------------
// WEBHOOK STRIPE — o Stripe avisa aqui quando um pagamento é concluído.
// Precisa vir ANTES do express.json(), porque a assinatura é conferida no corpo "cru".
// ---------------------------------------------------------------------------
app.post('/api/webhooks/stripe', express.raw({ type: 'application/json' }), (req, res) => {
  try {
    if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) {
      return res.status(400).json({ error: 'Webhook Stripe não configurado' });
    }

    const event = stripe.webhooks.constructEvent(
      req.body,
      req.headers['stripe-signature'],
      process.env.STRIPE_WEBHOOK_SECRET
    );

    // "completed" também dispara quando o cliente gera um boleto e ainda NÃO pagou.
    // Por isso só marcamos como pago se payment_status === 'paid'.
    // Boleto pago depois chega em "async_payment_succeeded".
    const s = event.data.object;
    const pago =
      (event.type === 'checkout.session.completed' && s.payment_status === 'paid') ||
      event.type === 'checkout.session.async_payment_succeeded';

    if (pago && s.metadata?.order_id) {
      db.markPaid(Number(s.metadata.order_id), 'stripe', s.id);
    }

    res.json({ received: true });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: 'Assinatura do webhook inválida' });
  }
});

app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------------------------
// ADMIN — proteção por token (header x-admin-token)
// ---------------------------------------------------------------------------
function tokenConfere(recebido, esperado) {
  const a = Buffer.from(String(recebido || ''));
  const b = Buffer.from(esperado);
  return a.length === b.length && crypto.timingSafeEqual(a, b); // comparação segura
}

function requireAdmin(req, res, next) {
  const token = ADMIN_TOKEN;
  if (!token) return res.status(503).json({ error: 'Defina ADMIN_TOKEN no .env' });
  if (!tokenConfere(req.header('x-admin-token'), token)) {
    return res.status(401).json({ error: 'Não autorizado' });
  }
  next();
}

// ---------------------------------------------------------------------------
// API pública
// ---------------------------------------------------------------------------
app.get('/api/health', (req, res) => res.json({
  ok: true,
  stripe: !!stripe,
  mercadopago: !!MP_TOKEN,
  products: db.getProducts().length
}));

// O front-end usa isso para mostrar o frete (o valor REAL é sempre recalculado no servidor)
app.get('/api/config', (req, res) => res.json({
  freightCents: FRETE_CENTS,
  freeShippingAboveCents: FRETE_GRATIS_ACIMA,
  stripe: !!stripe,
  mercadopago: !!MP_TOKEN,
  demo: DEMO
}));

app.get('/api/products', (req, res) => res.json(db.getProducts()));

// Rota única de checkout: recebe { method, items, customer }
app.post('/api/checkout', async (req, res) => {
  try {
    const result = await createCheckout(req.body, {
      stripe, mpToken: MP_TOKEN, siteUrl: SITE_URL, fetchFn: fetch, db, demo: DEMO
    });
    res.json(result);
  } catch (e) {
    if (!e.status || e.status >= 500) console.error(e);
    res.status(e.status || 500).json({
      error: e.status ? e.message : 'Erro ao iniciar o pagamento. Tente novamente.',
      field: e.field
    });
  }
});

// ---------------------------------------------------------------------------
// WEBHOOK MERCADO PAGO — confirmamos consultando o pagamento direto na API deles
// (não confiamos no corpo do aviso) e conferimos se o valor pago bate com o pedido.
// ---------------------------------------------------------------------------
app.post('/api/webhooks/mercadopago', async (req, res) => {
  try {
    const paymentId = req.query['data.id'] || req.body?.data?.id || req.body?.id;
    if (!paymentId || !MP_TOKEN) return res.sendStatus(200);

    const resp = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: `Bearer ${MP_TOKEN}` }
    });
    if (!resp.ok) return res.sendStatus(200);

    const payment = await resp.json();
    if (payment.status === 'approved' && payment.external_reference) {
      const order = db.getOrder(Number(payment.external_reference));
      const valorPago = Math.round(Number(payment.transaction_amount) * 100);
      if (order && valorPago === order.total_cents) {
        db.markPaid(order.id, 'mercadopago', String(payment.id));
      } else {
        console.error(`MP: valor não confere no pedido ${payment.external_reference}`, valorPago, order?.total_cents);
      }
    }

    res.sendStatus(200);
  } catch (e) {
    console.error(e);
    res.sendStatus(200);
  }
});

// ---------------------------------------------------------------------------
// PAGAMENTO SIMULADO — só existe com DEMO_MODE=true.
// Faz o papel do webhook: aprovar chama o mesmo db.markPaid que o gateway real chamaria.
// ---------------------------------------------------------------------------
if (DEMO) {
  app.get('/api/demo/orders/:id', (req, res) => {
    const o = db.getOrder(Number(req.params.id));
    if (!o || o.provider !== 'demo') return res.status(404).json({ error: 'Pedido não encontrado' });
    res.json({ id: o.id, status: o.status, total_cents: o.total_cents, shipping_cents: o.shipping_cents });
  });

  app.post('/api/demo/orders/:id/pay', (req, res) => {
    const o = db.getOrder(Number(req.params.id));
    if (!o || o.provider !== 'demo') return res.status(404).json({ error: 'Pedido não encontrado' });
    if (o.status !== 'pending') return res.status(409).json({ error: 'Este pedido já foi processado', status: o.status });
    if (req.body?.approve) db.markPaid(o.id, 'demo', `demo-${o.id}`);
    else db.failOrder(o.id);
    res.json({ ok: true, status: db.getOrder(o.id).status });
  });
}

// ---------------------------------------------------------------------------
// Rotas do admin
// ---------------------------------------------------------------------------
app.get('/api/admin/orders', requireAdmin, (req, res) => {
  res.json(db.listOrders());
});

app.post('/api/admin/orders/:id/mark-paid', requireAdmin, (req, res) => {
  db.markPaid(Number(req.params.id), req.body.provider || 'manual', req.body.external_id || 'manual');
  res.json({ ok: true });
});

app.patch('/api/admin/orders/:id/fulfillment', requireAdmin, (req, res) => {
  const allowed = ['paid_pending_supplier', 'paid_separating', 'shipped', 'delivered', 'cancelled'];
  if (!allowed.includes(req.body.fulfillment_status)) {
    return res.status(400).json({ error: 'Status inválido' });
  }
  db.updateFulfillment(Number(req.params.id), req.body.fulfillment_status, req.body.tracking_code);
  res.json({ ok: true });
});

// Só liga o servidor quando o arquivo é executado direto (npm start).
// Nos testes, o app é importado sem abrir a porta.
if (require.main === module) {
  app.listen(process.env.PORT || 3000, () =>
    console.log(`AUDAX no ar: ${SITE_URL}${DEMO ? ' (modo demonstração)' : ''}`));
}

module.exports = app;
