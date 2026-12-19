// Testes das validações de dados do cliente (rode com: npm test)
const test = require('node:test');
const assert = require('node:assert');
const { validarCPF, validarCliente } = require('../validators');

const cliente = {
  name: 'Maria Exemplo', email: 'Maria@Exemplo.com', phone: '(11) 91234-5678', cpf: '529.982.247-25',
  cep: '01310-100', street: 'Avenida Paulista', number: '1000', complement: '',
  neighborhood: 'Bela Vista', city: 'São Paulo', state: 'sp'
};

test('CPF: aceita válido e recusa inválido', () => {
  assert.ok(validarCPF('529.982.247-25'));
  assert.ok(!validarCPF('529.982.247-24'));   // dígito verificador errado
  assert.ok(!validarCPF('111.111.111-11'));   // todos iguais
  assert.ok(!validarCPF('123'));
});

test('cliente válido é normalizado', () => {
  const c = validarCliente(cliente);
  assert.equal(c.email, 'maria@exemplo.com');
  assert.equal(c.cpf, '52998224725');
  assert.equal(c.phone, '11912345678');
  assert.equal(c.state, 'SP');
});

test('cada campo inválido aponta o campo certo', () => {
  const casos = { name: 'Maria', email: 'x', phone: '123', cpf: '123', cep: '1', state: 'XX', street: '', neighborhood: '', city: '' };
  for (const [campo, valor] of Object.entries(casos)) {
    assert.throws(() => validarCliente({ ...cliente, [campo]: valor }), e => e.field === campo && e.status === 400, campo);
  }
});
