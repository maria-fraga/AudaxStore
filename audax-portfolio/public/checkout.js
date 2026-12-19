// public/checkout.js — página de checkout
//
// O que acontece aqui:
//   1. lê o carrinho do localStorage e busca preços no servidor (só para MOSTRAR o resumo)
//   2. ajuda o cliente a preencher (máscaras de CPF/CEP/telefone, busca de endereço pelo CEP)
//   3. ao enviar, manda { method, items, customer } para POST /api/checkout
//   4. o servidor valida TUDO de novo, cria o pedido e devolve a URL de pagamento
//   5. redirecionamos o cliente para essa URL (Mercado Pago ou Stripe)

const $ = s => document.querySelector(s);
const money = v => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

let cart = [];
try { cart = JSON.parse(localStorage.getItem('audax_cart') || '[]'); } catch { cart = []; }
let products = [];
let config = { freightCents: 1990, freeShippingAboveCents: 29900, stripe: true, mercadopago: true };

// ---------- resumo do pedido ----------
function renderResumo() {
  const itens = cart.map(i => ({ ...i, p: products.find(p => p.id === i.id) })).filter(i => i.p);
  if (!itens.length) {
    $('#resumoItens').innerHTML = '<p class="muted">Seu carrinho está vazio. <a href="/" style="text-decoration:underline">Voltar à loja</a></p>';
    $('#pagar').disabled = true;
    return;
  }
  $('#resumoItens').innerHTML = itens.map(i => `
    <div class="item"><div><strong>${esc(i.p.name)}</strong><br><small>Tam. ${esc(i.size)} · ${i.qty}x</small></div>
    <div>${money(i.p.price * i.qty)}</div></div>`).join('');

  const subtotal = itens.reduce((s, i) => s + i.p.price * i.qty, 0);
  const frete = subtotal * 100 >= config.freeShippingAboveCents ? 0 : config.freightCents / 100;
  $('#rSub').textContent = money(subtotal);
  $('#rFrete').textContent = frete === 0 ? 'Grátis' : money(frete);
  $('#rTotal').textContent = money(subtotal + frete);
}

// ---------- máscaras (só deixam o campo bonito; a validação de verdade é no servidor) ----------
const dig = v => v.replace(/\D/g, '');
const mascaras = {
  cpf: v => dig(v).slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2'),
  cep: v => dig(v).slice(0, 8).replace(/(\d{5})(\d)/, '$1-$2'),
  phone: v => {
    const d = dig(v).slice(0, 11);
    if (d.length <= 2) return d;
    if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  }
};
for (const [id, fn] of Object.entries(mascaras)) {
  $('#' + id).addEventListener('input', e => { e.target.value = fn(e.target.value); });
}
$('#state').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, ''); });

// ---------- busca de endereço pelo CEP (ViaCEP, serviço gratuito dos Correios/comunidade) ----------
$('#cep').addEventListener('input', async e => {
  const cep = dig(e.target.value);
  if (cep.length !== 8) return;
  try {
    const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
    const d = await r.json();
    if (d.erro) return; // CEP não encontrado: o cliente preenche na mão
    const set = (id, val) => { if (val) $('#' + id).value = val; };
    set('street', d.logradouro); set('neighborhood', d.bairro); set('city', d.localidade); set('state', d.uf);
    $('#number').focus();
  } catch { /* sem internet ou ViaCEP fora do ar: tudo bem, preenche manualmente */ }
});

// ---------- erros por campo ----------
function limparErros() {
  document.querySelectorAll('.campo').forEach(c => { c.classList.remove('erro'); c.querySelector('.msg').textContent = ''; });
  $('#erroGeral').textContent = '';
}
function mostrarErro(msg, field) {
  const campo = field && document.querySelector(`.campo[data-campo="${field}"]`);
  if (campo) {
    campo.classList.add('erro');
    campo.querySelector('.msg').textContent = msg;
    campo.querySelector('input').focus();
  } else {
    $('#erroGeral').textContent = msg;
  }
}

// ---------- enviar ----------
$('#form').addEventListener('submit', async e => {
  e.preventDefault();
  limparErros();

  const f = new FormData(e.target);
  const customer = Object.fromEntries(
    ['name', 'email', 'phone', 'cpf', 'cep', 'street', 'number', 'complement', 'neighborhood', 'city', 'state']
      .map(k => [k, (f.get(k) || '').toString()])
  );
  const method = f.get('method');
  const items = cart.map(i => ({ id: i.id, size: i.size, qty: i.qty })); // sem preço!

  const btn = $('#pagar'); const original = btn.textContent;
  btn.disabled = true; btn.textContent = 'Aguarde…';
  try {
    const res = await fetch('/api/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, items, customer })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) {
      const err = new Error(data.error || 'Não foi possível iniciar o pagamento.');
      err.field = data.field; throw err;
    }
    location.href = data.url; // vai para o Mercado Pago / Stripe
  } catch (err) {
    mostrarErro(err.message, err.field);
    btn.disabled = false; btn.textContent = original;
  }
});

// ---------- modo demonstração (portfólio) ----------
function ativarDemo() {
  // 1) opção "pagamento simulado", já marcada
  const opcao = document.createElement('label');
  opcao.className = 'pag';
  opcao.innerHTML = `<input type="radio" name="method" value="demo" checked>
    <div><strong>Pagamento simulado (demonstração)</strong>
    <span>Nenhum valor é cobrado. Você escolhe se o pagamento é aprovado ou recusado.</span></div>`;
  $('#pagamentos').prepend(opcao);

  // 2) botão que preenche o formulário com dados fictícios, para testar rápido
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-ghost';
  btn.style.margin = '18px 0 4px';
  btn.textContent = 'Preencher com dados de exemplo';
  btn.addEventListener('click', () => {
    const exemplo = {
      name: 'Maria Exemplo', email: 'maria@exemplo.com', phone: '(11) 91234-5678',
      cpf: '529.982.247-25', cep: '01310-100', street: 'Avenida Paulista', number: '1000',
      complement: 'Ap 12', neighborhood: 'Bela Vista', city: 'São Paulo', state: 'SP'
    };
    for (const [id, v] of Object.entries(exemplo)) $('#' + id).value = v;
  });
  $('#form h2').before(btn);
}

// ---------- início ----------
(async () => {
  try {
    const [rc, rp] = await Promise.all([fetch('/api/config'), fetch('/api/products')]);
    if (rc.ok) config = await rc.json();
    if (rp.ok) products = await rp.json();
  } catch { /* servidor fora do ar */ }

  if (config.demo) ativarDemo();

  // se um gateway não está configurado no .env, esconde a opção
  if (!config.mercadopago) $('#pagMP').style.display = 'none';
  if (!config.stripe) $('#pagStripe').style.display = 'none';
  if (!config.demo && !config.mercadopago && config.stripe) $('#pagStripe input').checked = true;

  renderResumo();
})();
