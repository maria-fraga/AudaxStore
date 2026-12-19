// checkout.js — a lógica do checkout, separada do servidor para ficar fácil de ler e testar.
//
// Fluxo:
//   1. valida os dados do cliente (validators.js)
//   2. monta o pedido calculando preço e frete NO SERVIDOR
//   3. salva o pedido no banco (com endereço e dados do cliente)
//   4. cria a sessão de pagamento no Stripe ou no Mercado Pago
//   5. devolve a URL de pagamento; o navegador é redirecionado para lá

const { erro, validarCliente } = require('./validators');

// >>> Quando fizer o frete por CEP (Melhor Envio), é SÓ esta função que muda. <<<
const FRETE_CENTS = 1990;
const FRETE_GRATIS_ACIMA = 29900;

function calcularFrete(subtotalCents /*, cep */) {
  return subtotalCents >= FRETE_GRATIS_ACIMA ? 0 : FRETE_CENTS;
}

function montarPedido(items, getProduct) {
  if (!Array.isArray(items) || !items.length) throw erro('Carrinho vazio.', 400, 'cart');
  if (items.length > 30) throw erro('Carrinho grande demais.', 400, 'cart');

  const itens = items.map(({ id, size, qty }) => {
    const p = getProduct(id);
    if (!p) throw erro(`Produto não encontrado: ${id}`, 400, 'cart');

    const variant = p.variants.find(v => v.size === size);
    if (!variant) throw erro(`Tamanho inválido para ${p.name}: ${size}`, 400, 'cart');

    const q = Number(qty);
    if (!Number.isInteger(q) || q < 1 || q > 10) throw erro('Quantidade inválida (1 a 10).', 400, 'cart');

    if (p.track_stock && variant.stock < q) {
      throw erro(`Estoque insuficiente para ${p.name} - ${size}.`, 400, 'cart');
    }

    return {
      product_id: p.id,
      title: `${p.name} - Tam. ${size}`,
      size,
      quantity: q,
      unitAmountCents: p.price_cents,   // <- o preço vem do BANCO, nunca do navegador
      unit_price: p.price_cents / 100,
      image: p.image,
      is_dropship: !!p.is_dropship,
      supplier_name: p.supplier_name,
      supplier_sku: p.supplier_sku,
      supplier_cost_cents: p.supplier_cost_cents
    };
  });

  return { itens };
}

// deps = { stripe, mpToken, siteUrl, fetchFn, demo, db: { getProduct, createOrder, failOrder } }
async function createCheckout(body, deps) {
  const { stripe, mpToken, siteUrl, fetchFn = fetch, db, demo = false } = deps;
  const method = body?.method;
  if (method === 'demo' && !demo) throw erro('Modo demonstração desligado (DEMO_MODE).', 400, 'method');
  if (method !== 'stripe' && method !== 'mercadopago' && method !== 'demo') {
    throw erro('Escolha uma forma de pagamento.', 400, 'method');
  }
  if (method === 'stripe' && !stripe) throw erro('Stripe não configurado no .env', 400);
  if (method === 'mercadopago' && !mpToken) throw erro('Mercado Pago não configurado no .env', 400);

  const customer = validarCliente(body.customer);          // 1
  const { itens } = montarPedido(body.items, db.getProduct); // 2
  const subtotalCents = itens.reduce((s, i) => s + i.unitAmountCents * i.quantity, 0);
  const freteCents = calcularFrete(subtotalCents, customer.cep);
  const totalCents = subtotalCents + freteCents;

  const orderId = db.createOrder(                           // 3
    { provider: method, subtotalCents, freteCents, totalCents }, itens, customer
  );

  try {
    const pedido = { orderId, itens, subtotalCents, freteCents, totalCents, customer };
    let url;                                                // 4
    if (method === 'demo') {
      // Modo portfólio: em vez de um gateway real, vai para uma página que simula o pagamento
      url = `/pagamento-demo.html?pedido=${orderId}`;
    } else if (method === 'stripe') {
      url = await criarSessaoStripe(pedido, { stripe, siteUrl });
    } else {
      url = await criarPreferenciaMP(pedido, { mpToken, siteUrl, fetchFn });
    }
    return { url, orderId };                                // 5
  } catch (e) {
    db.failOrder(orderId);
    throw e;
  }
}

async function criarSessaoStripe(p, { stripe, siteUrl }) {
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    locale: 'pt-BR',
    customer_email: p.customer.email,
    line_items: p.itens.map(i => ({
      quantity: i.quantity,
      price_data: {
        currency: 'brl',
        unit_amount: i.unitAmountCents,
        product_data: { name: i.title, images: [i.image] }
      }
    })),
    shipping_options: p.freteCents > 0 ? [{
      shipping_rate_data: {
        display_name: 'Frete padrão',
        type: 'fixed_amount',
        fixed_amount: { amount: p.freteCents, currency: 'brl' }
      }
    }] : undefined,
    success_url: `${siteUrl}/sucesso.html?pedido=${p.orderId}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${siteUrl}/cancelado.html?pedido=${p.orderId}`,
    metadata: { order_id: String(p.orderId) }
  });
  return session.url;
}

async function criarPreferenciaMP(p, { mpToken, siteUrl, fetchFn }) {
  const items = p.itens.map(i => ({
    title: i.title,
    quantity: i.quantity,
    unit_price: i.unit_price,
    currency_id: 'BRL'
  }));
  if (p.freteCents > 0) {
    items.push({ title: 'Frete padrão', quantity: 1, unit_price: p.freteCents / 100, currency_id: 'BRL' });
  }

  const [nome, ...resto] = p.customer.name.split(' ');
  const c = p.customer;

  const preferencia = {
    items,
    external_reference: String(p.orderId),
    payer: {
      name: nome,
      surname: resto.join(' '),
      email: c.email,
      phone: { area_code: c.phone.slice(0, 2), number: c.phone.slice(2) },
      identification: { type: 'CPF', number: c.cpf },
      address: { zip_code: c.cep, street_name: c.street, street_number: c.number }
    },
    back_urls: {
      success: `${siteUrl}/sucesso.html?pedido=${p.orderId}`,
      failure: `${siteUrl}/cancelado.html?pedido=${p.orderId}`,
      pending: `${siteUrl}/sucesso.html?pedido=${p.orderId}&pendente=1`
    },
    auto_return: 'approved',
    binary_mode: true
  };

  // O Mercado Pago só aceita notification_url pública e com https.
  // Em localhost isso fica de fora (e o webhook você configura via ngrok, veja o README).
  if (siteUrl.startsWith('https://')) {
    preferencia.notification_url = `${siteUrl}/api/webhooks/mercadopago`;
  }

  const resp = await fetchFn('https://api.mercadopago.com/checkout/preferences', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mpToken}` },
    body: JSON.stringify(preferencia)
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.init_point) {
    console.error('Mercado Pago:', data);
    throw erro('Erro ao criar checkout no Mercado Pago.', 502);
  }
  return data.init_point;
}

module.exports = {
  createCheckout, montarPedido, calcularFrete, FRETE_CENTS, FRETE_GRATIS_ACIMA
};
