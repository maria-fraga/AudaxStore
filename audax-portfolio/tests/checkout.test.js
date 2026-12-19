// Testes do fluxo de compra, com gateways falsos (nenhuma chamada real é feita)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');

process.env.DATABASE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'audax-')), 'teste.db');
const db = require('../db');
const { createCheckout, calcularFrete } = require('../checkout');

const cliente = {
  name: 'Maria Exemplo', email: 'maria@exemplo.com', phone: '11912345678', cpf: '52998224725',
  cep: '01310100', street: 'Avenida Paulista', number: '1000', neighborhood: 'Bela Vista', city: 'São Paulo', state: 'SP'
};
const itens = [{ id: 'camiseta-branca-logo', size: 'M', qty: 2 }];

function deps(extra = {}) {
  const chamadas = [];
  return {
    chamadas, db, siteUrl: 'https://loja.exemplo', mpToken: 'TEST', demo: true,
    stripe: { checkout: { sessions: { create: async a => { chamadas.push(a); return { url: 'https://stripe.exemplo/pagar' }; } } } },
    fetchFn: async (u, o) => { chamadas.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ init_point: 'https://mp.exemplo/pagar' }) }; },
    ...extra
  };
}

test('frete: grátis a partir de R$ 299', () => {
  assert.equal(calcularFrete(29900), 0);
  assert.equal(calcularFrete(29899), 1990);
});

test('pedido salva cliente, endereço e total calculado no servidor', async () => {
  const d = deps();
  const r = await createCheckout({ method: 'stripe', items: itens, customer: cliente }, d);
  const o = db.getOrder(r.orderId);
  assert.equal(o.total_cents, 11990 * 2 + 1990);
  assert.equal(o.ship_city, 'São Paulo');
  assert.equal(d.chamadas[0].metadata.order_id, String(r.orderId));
});

test('preço enviado pelo navegador é ignorado', async () => {
  const r = await createCheckout({ method: 'stripe', items: [{ id: 'jaqueta-couro', size: 'P', qty: 1, price: 1 }], customer: cliente }, deps());
  assert.equal(db.getOrder(r.orderId).subtotal_cents, 39990);
});

test('Mercado Pago recebe pagador e notification_url (https)', async () => {
  const d = deps();
  await createCheckout({ method: 'mercadopago', items: itens, customer: cliente }, d);
  assert.equal(d.chamadas[0].payer.identification.number, '52998224725');
  assert.equal(d.chamadas[0].notification_url, 'https://loja.exemplo/api/webhooks/mercadopago');
});

test('falha no gateway marca o pedido como failed', async () => {
  const d = deps({ fetchFn: async () => ({ ok: false, json: async () => ({}) }) });
  await assert.rejects(() => createCheckout({ method: 'mercadopago', items: itens, customer: cliente }, d), e => e.status === 502);
  assert.equal(db.listOrders()[0].status, 'failed');
});

test('modo demo: só funciona com DEMO_MODE ligado', async () => {
  const r = await createCheckout({ method: 'demo', items: itens, customer: cliente }, deps());
  assert.equal(r.url, `/pagamento-demo.html?pedido=${r.orderId}`);
  await assert.rejects(() => createCheckout({ method: 'demo', items: itens, customer: cliente }, deps({ demo: false })), e => e.field === 'method');
});

test('pagamento aprovado baixa o estoque uma única vez', async () => {
  const r = await createCheckout({ method: 'demo', items: itens, customer: cliente }, deps());
  const estoque = () => db.getProduct('camiseta-branca-logo').variants.find(v => v.size === 'M').stock;
  const antes = estoque();
  db.markPaid(r.orderId, 'demo', 'x');
  db.markPaid(r.orderId, 'demo', 'x');   // aviso repetido do gateway
  assert.equal(antes - estoque(), 2);
  assert.equal(db.getOrder(r.orderId).status, 'paid');
});
