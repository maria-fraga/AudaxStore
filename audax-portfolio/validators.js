// validators.js
// Funções que conferem os dados do cliente ANTES de salvar no banco.
// Regra de ouro: nunca confie no que vem do navegador. Sempre valide aqui no servidor.

function erro(msg, status = 400, field) {
  const e = new Error(msg);
  e.status = status;
  if (field) e.field = field;
  return e;
}

const soDigitos = v => String(v ?? '').replace(/\D/g, '');

// Tira caracteres de controle, espaços sobrando e limita o tamanho
function limpar(v, max = 120) {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

// CPF: confere os 2 dígitos verificadores (o algoritmo oficial)
function validarCPF(raw) {
  const cpf = soDigitos(raw);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false; // 11111111111 etc. não valem
  for (const t of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < t; i++) soma += Number(cpf[i]) * (t + 1 - i);
    const digito = ((soma * 10) % 11) % 10;
    if (digito !== Number(cpf[t])) return false;
  }
  return true;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA',
  'PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];

// Recebe o objeto "customer" que veio do formulário e devolve uma versão limpa
// ou lança um erro dizendo QUAL campo está errado (o front-end destaca o campo).
function validarCliente(c = {}) {
  const nome = limpar(c.name, 100);
  if (nome.split(' ').filter(Boolean).length < 2) {
    throw erro('Informe nome e sobrenome.', 400, 'name');
  }

  const email = limpar(c.email, 120).toLowerCase();
  if (!EMAIL_RE.test(email)) throw erro('E-mail inválido.', 400, 'email');

  let telefone = soDigitos(c.phone);
  if (telefone.startsWith('55') && telefone.length > 11) telefone = telefone.slice(2);
  if (telefone.length < 10 || telefone.length > 11) {
    throw erro('Celular inválido. Use DDD + número.', 400, 'phone');
  }

  if (!validarCPF(c.cpf)) throw erro('CPF inválido.', 400, 'cpf');

  const cep = soDigitos(c.cep);
  if (cep.length !== 8) throw erro('CEP inválido.', 400, 'cep');

  const rua = limpar(c.street, 120);
  if (rua.length < 2) throw erro('Informe a rua.', 400, 'street');

  const numero = limpar(c.number, 10);
  if (!numero) throw erro('Informe o número (ou "s/n").', 400, 'number');

  const bairro = limpar(c.neighborhood, 80);
  if (bairro.length < 2) throw erro('Informe o bairro.', 400, 'neighborhood');

  const cidade = limpar(c.city, 80);
  if (cidade.length < 2) throw erro('Informe a cidade.', 400, 'city');

  const uf = limpar(c.state, 2).toUpperCase();
  if (!UFS.includes(uf)) throw erro('Estado (UF) inválido.', 400, 'state');

  return {
    name: nome,
    email,
    phone: telefone,
    cpf: soDigitos(c.cpf),
    cep,
    street: rua,
    number: numero,
    complement: limpar(c.complement, 60),
    neighborhood: bairro,
    city: cidade,
    state: uf
  };
}

module.exports = { erro, soDigitos, limpar, validarCPF, validarCliente, UFS };
