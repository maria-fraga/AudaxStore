// public/app.js — vitrine + carrinho (página inicial)
//
// O carrinho fica no localStorage do navegador: uma lista de { id, size, qty, key }.
// Só guardamos O QUÊ o cliente quer. O PREÇO nunca é guardado aqui; o servidor
// sempre recalcula tudo na hora do checkout.

let products = [];
let config = { freightCents: 1990, freeShippingAboveCents: 29900 };
let cart = [];
try { cart = JSON.parse(localStorage.getItem('audax_cart') || '[]'); } catch { cart = []; }

const money = v => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const $ = s => document.querySelector(s);

// Evita que um texto com < > " quebre o HTML (proteção contra XSS)
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2400);
}
function saveCart() { localStorage.setItem('audax_cart', JSON.stringify(cart)); }
function updateCount() { $('#cartCount').textContent = cart.reduce((s, i) => s + i.qty, 0); }

function renderFiltros(filter = 'Todos') {
  const cats = ['Todos', ...new Set(products.map(p => p.category))];
  $('#filtros').innerHTML = cats.map(c =>
    `<button class="filter ${c === filter ? 'active' : ''}" data-filter="${esc(c)}">${esc(c)}</button>`
  ).join('');
}

function renderProducts(filter = 'Todos') {
  const list = filter === 'Todos' ? products : products.filter(p => p.category === filter);
  $('#grid').innerHTML = list.map(p => `
    <article class="card" data-id="${esc(p.id)}">
      <div class="foto"><img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy"></div>
      <div class="info">
        <h3>${esc(p.name)}</h3>
        <p class="desc">${esc(p.desc)}</p>
        <p class="preco">${p.oldPrice ? `<s>${money(p.oldPrice)}</s>` : ''}${money(p.price)}</p>
        <div class="sizes">${p.sizes.map(s => `<button type="button" class="size-btn" data-size="${esc(s)}">${esc(s)}</button>`).join('')}</div>
        <button class="btn add-btn">Adicionar ao carrinho</button>
      </div>
    </article>`).join('') || '<p class="muted">Nenhum produto nesta categoria.</p>';
}

function renderCart() {
  updateCount();
  // remove do carrinho itens de produtos que não existem mais
  cart = cart.filter(i => products.some(p => p.id === i.id));
  saveCart();

  const checkout = $('#irCheckout');
  if (!cart.length) {
    $('#cartItems').innerHTML = '<p class="muted" style="padding:16px 0">Seu carrinho está vazio.</p>';
    $('#subtotal').textContent = money(0);
    checkout.style.display = 'none';
    return;
  }
  checkout.style.display = '';

  let subtotal = 0;
  $('#cartItems').innerHTML = cart.map(i => {
    const p = products.find(x => x.id === i.id);
    subtotal += p.price * i.qty;
    return `<div class="item">
      <div><strong>${esc(p.name)}</strong><br><small>Tam. ${esc(i.size)}</small><br>${money(p.price * i.qty)}</div>
      <div class="qty">
        <button data-action="dec" data-key="${esc(i.key)}" aria-label="Diminuir">−</button> ${i.qty}
        <button data-action="inc" data-key="${esc(i.key)}" aria-label="Aumentar">+</button>
        <button data-action="remove" data-key="${esc(i.key)}" aria-label="Remover">✕</button>
      </div></div>`;
  }).join('');
  $('#subtotal').textContent = money(subtotal);

  const falta = config.freeShippingAboveCents / 100 - subtotal;
  $('#freteNota').textContent = falta > 0
    ? `Faltam ${money(falta)} para frete grátis.`
    : 'Você ganhou frete grátis!';
}

function addToCart(id, size) {
  if (!size) return toast('Selecione um tamanho primeiro.');
  const key = `${id}|${size}`;
  const found = cart.find(i => i.key === key);
  if (found) found.qty = Math.min(10, found.qty + 1); else cart.push({ id, size, qty: 1, key });
  saveCart(); renderCart(); toast('Adicionado ao carrinho'); openCart();
}
function openCart() { $('#cartDrawer').classList.add('open'); $('#overlay').classList.add('show'); }
function closeCart() { $('#cartDrawer').classList.remove('open'); $('#overlay').classList.remove('show'); }

// ---------- eventos ----------
$('#grid').addEventListener('click', e => {
  const sizeBtn = e.target.closest('.size-btn');
  if (sizeBtn) {
    sizeBtn.parentElement.querySelectorAll('.size-btn').forEach(b => b.classList.remove('active'));
    sizeBtn.classList.add('active');
    return;
  }
  const addBtn = e.target.closest('.add-btn');
  if (addBtn) {
    const card = addBtn.closest('.card');
    addToCart(card.dataset.id, card.querySelector('.size-btn.active')?.dataset.size);
  }
});

$('#cartItems').addEventListener('click', e => {
  const b = e.target.closest('button[data-action]'); if (!b) return;
  const item = cart.find(i => i.key === b.dataset.key); if (!item) return;
  if (b.dataset.action === 'inc') item.qty = Math.min(10, item.qty + 1);
  if (b.dataset.action === 'dec') item.qty -= 1;
  if (b.dataset.action === 'remove' || item.qty < 1) cart = cart.filter(i => i.key !== item.key);
  saveCart(); renderCart();
});

$('#filtros').addEventListener('click', e => {
  const b = e.target.closest('.filter'); if (!b) return;
  renderFiltros(b.dataset.filter); renderProducts(b.dataset.filter);
});

$('#openCart').addEventListener('click', openCart);
$('#closeCart').addEventListener('click', closeCart);
$('#overlay').addEventListener('click', closeCart);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeCart(); });

// Faixa no topo quando o site roda em modo demonstração (portfólio)
function mostrarFaixaDemo() {
  const faixa = document.createElement('div');
  faixa.style.cssText = 'background:#ff2d87;color:#0a0a0b;text-align:center;padding:8px 5vw;' +
    'font:500 11.5px/1.4 var(--mono);letter-spacing:.12em;text-transform:uppercase';
  faixa.textContent = 'Projeto de portfólio · pagamentos simulados · nenhum valor é cobrado';
  document.body.prepend(faixa);
}

// ---------- início: busca config e produtos no servidor ----------
(async () => {
  try {
    const [rc, rp] = await Promise.all([fetch('/api/config'), fetch('/api/products')]);
    if (!rp.ok) throw new Error();
    if (rc.ok) config = await rc.json();
    products = await rp.json();

    const gratis = money(config.freeShippingAboveCents / 100).replace(',00', '');
    $('#aviso').textContent = `Frete grátis acima de ${gratis} · Pix, cartão ou boleto · Troca em até 7 dias`;
    $('#liFrete').textContent = `Frete grátis acima de ${gratis}.`;

    if (config.demo) mostrarFaixaDemo();
    renderFiltros(); renderProducts();
  } catch {
    $('#grid').innerHTML = '<p class="muted">Erro ao carregar. Inicie o servidor com <strong>npm start</strong>.</p>';
  }
  renderCart();
})();
