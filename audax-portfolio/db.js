// db.js — banco de dados SQLite (um arquivo: audax.db)
//
// Usa o SQLite que já vem DENTRO do Node.js (módulo "node:sqlite", Node 22.13 ou mais novo).
// Assim não precisa instalar nada extra nem compilar nada (o que dava erro no Windows).
const { DatabaseSync } = require('node:sqlite');
const path = require('path');

const db = new DatabaseSync(process.env.DATABASE_PATH || path.join(__dirname, 'audax.db'));
db.exec('PRAGMA journal_mode = WAL');

// Transação: executa tudo ou nada. Se der erro no meio, desfaz (ROLLBACK).
function transaction(fn) {
  db.exec('BEGIN');
  try {
    fn();
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

db.exec(`
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  old_price_cents INTEGER,
  image TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_dropship INTEGER NOT NULL DEFAULT 0,
  supplier_name TEXT,
  supplier_sku TEXT,
  supplier_cost_cents INTEGER,
  track_stock INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS product_variants (
  product_id TEXT NOT NULL,
  size TEXT NOT NULL,
  stock INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(product_id, size),
  FOREIGN KEY(product_id) REFERENCES products(id)
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL DEFAULT 'pending',
  provider TEXT,
  external_id TEXT,
  subtotal_cents INTEGER NOT NULL,
  shipping_cents INTEGER NOT NULL,
  total_cents INTEGER NOT NULL,
  fulfillment_status TEXT NOT NULL DEFAULT 'awaiting_payment',
  tracking_code TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT
);

CREATE TABLE IF NOT EXISTS order_items (
  order_id INTEGER NOT NULL,
  product_id TEXT NOT NULL,
  size TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  is_dropship INTEGER NOT NULL DEFAULT 0,
  supplier_name TEXT,
  supplier_sku TEXT,
  supplier_cost_cents INTEGER,
  FOREIGN KEY(order_id) REFERENCES orders(id)
);
`);

// ---------------------------------------------------------------------------
// MIGRAÇÃO: adiciona as colunas do cliente na tabela orders.
// Só adiciona se ainda não existirem, então funciona tanto num banco novo
// quanto no seu audax.db antigo (sem perder nenhum pedido que já exista).
// ---------------------------------------------------------------------------
const COLUNAS_CLIENTE = [
  'customer_name', 'customer_email', 'customer_phone', 'customer_cpf',
  'ship_cep', 'ship_street', 'ship_number', 'ship_complement',
  'ship_neighborhood', 'ship_city', 'ship_state'
];
const colunasAtuais = db.prepare('PRAGMA table_info(orders)').all().map(c => c.name);
for (const col of COLUNAS_CLIENTE) {
  if (!colunasAtuais.includes(col)) db.exec(`ALTER TABLE orders ADD COLUMN ${col} TEXT`);
}

function seedIfEmpty() {
  const { c } = db.prepare('SELECT COUNT(*) AS c FROM products').get();
  if (c > 0) return;

  let seed = [];
  try { seed = require('./products.json'); } catch { return; }

  const insP = db.prepare(`
    INSERT INTO products
    (id,name,category,price_cents,old_price_cents,image,description,is_dropship,supplier_name,supplier_sku,supplier_cost_cents,track_stock)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
  `);
  const insV = db.prepare('INSERT INTO product_variants(product_id,size,stock) VALUES(?,?,?)');

  transaction(() => {
    for (const p of seed) {
      const dropship = p.is_dropship ? 1 : 0;
      insP.run(
        p.id, p.name, p.category,
        Math.round(p.price * 100),
        p.oldPrice ? Math.round(p.oldPrice * 100) : null,
        p.image, p.desc || '', dropship,
        p.supplier_name || null,
        p.supplier_sku || null,
        p.supplier_cost ? Math.round(p.supplier_cost * 100) : null,
        dropship ? 0 : 1
      );
      for (const size of p.sizes || []) {
        insV.run(p.id, size, dropship ? 0 : Number(p.stock ?? 10));
      }
    }
  });
}
seedIfEmpty();

function productRow(id) {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!p) return null;
  p.variants = db.prepare(
    'SELECT size, stock FROM product_variants WHERE product_id = ? ORDER BY rowid'
  ).all(id);
  p.sizes = p.variants.map(v => v.size);
  return p;
}

function getProducts() {
  return db.prepare('SELECT id FROM products ORDER BY name').all()
    .map(({ id }) => productRow(id))
    .map(p => ({
      id: p.id,
      name: p.name,
      category: p.category,
      price: p.price_cents / 100,
      ...(p.old_price_cents ? { oldPrice: p.old_price_cents / 100 } : {}),
      image: p.image,
      desc: p.description,
      sizes: p.sizes,
      variants: p.variants,
      is_dropship: !!p.is_dropship
    }));
}

function getProduct(id) {
  return productRow(id);
}

// Cria o pedido + itens + dados do cliente, tudo numa transação:
// ou grava tudo, ou não grava nada.
function createOrder(order, items, customer) {
  let orderId;
  transaction(() => {
    const info = db.prepare(`
      INSERT INTO orders(
        provider, subtotal_cents, shipping_cents, total_cents,
        customer_name, customer_email, customer_phone, customer_cpf,
        ship_cep, ship_street, ship_number, ship_complement,
        ship_neighborhood, ship_city, ship_state
      ) VALUES (?,?,?,?, ?,?,?,?, ?,?,?,?, ?,?,?)
    `).run(
      order.provider, order.subtotalCents, order.freteCents, order.totalCents,
      customer.name, customer.email, customer.phone, customer.cpf,
      customer.cep, customer.street, customer.number, customer.complement || null,
      customer.neighborhood, customer.city, customer.state
    );

    orderId = Number(info.lastInsertRowid);

    const ins = db.prepare(`
      INSERT INTO order_items
      (order_id,product_id,size,quantity,unit_price_cents,is_dropship,supplier_name,supplier_sku,supplier_cost_cents)
      VALUES(?,?,?,?,?,?,?,?,?)
    `);

    for (const i of items) {
      ins.run(
        orderId, i.product_id, i.size, i.quantity,
        i.unitAmountCents, i.is_dropship ? 1 : 0,
        i.supplier_name || null,
        i.supplier_sku || null,
        i.supplier_cost_cents || null
      );
    }
  });
  return orderId;
}

function getOrder(id) {
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(id) || null;
}

// Se o gateway falhar depois de criarmos o pedido, marcamos como "failed"
// para não ficar um pedido "pending" eterno no painel.
function failOrder(orderId) {
  db.prepare("UPDATE orders SET status = 'failed' WHERE id = ? AND status = 'pending'").run(orderId);
}

// Chamada quando o pagamento é CONFIRMADO (pelo webhook).
// É idempotente: se o gateway avisar 2x, o estoque só baixa 1x.
function markPaid(orderId, provider, externalId) {
  transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!order || order.status === 'paid') return;

    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
    const dec = db.prepare(`
      UPDATE product_variants
      SET stock = MAX(stock - ?, 0)
      WHERE product_id = ? AND size = ?
    `);

    for (const item of items) {
      if (!item.is_dropship) dec.run(item.quantity, item.product_id, item.size);
    }

    db.prepare(`
      UPDATE orders
      SET status = 'paid', provider = ?, external_id = ?,
          paid_at = datetime('now'), fulfillment_status = ?
      WHERE id = ?
    `).run(
      provider, externalId,
      items.some(i => i.is_dropship) ? 'paid_pending_supplier' : 'paid_separating',
      orderId
    );
  });
}

function listOrders() {
  const orders = db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 200').all();
  const items = db.prepare('SELECT * FROM order_items').all();
  return orders.map(o => ({ ...o, items: items.filter(i => i.order_id === o.id) }));
}

function updateFulfillment(orderId, status, trackingCode) {
  db.prepare('UPDATE orders SET fulfillment_status = ?, tracking_code = ? WHERE id = ?')
    .run(status, trackingCode || null, orderId);
}

module.exports = {
  getProducts, getProduct, createOrder, getOrder, failOrder,
  markPaid, listOrders, updateFulfillment
};
