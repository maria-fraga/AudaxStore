# AUDAX Streetwear — loja virtual

Loja virtual completa para uma marca de streetwear, feita com **Node.js, Express e SQLite**, sem framework no front-end. Tem vitrine, carrinho, checkout com validação de dados, integração com **Mercado Pago** e **Stripe**, confirmação de pagamento por **webhook** e painel de pedidos.

> Projeto pessoal de estudo. A versão publicada roda em **modo demonstração**: o pagamento é simulado e nenhum valor é cobrado.

## 🔗 Demo

**[https://audaxstore.onrender.com](https://audaxstore.onrender.com)**

>  **A primeira abertura pode levar até 1 minuto.** O site está hospedado no plano gratuito do Render, que desliga o servidor depois de 15 minutos sem acessos. No primeiro acesso ele religa sozinho; depois disso fica rápido. Pedidos de teste são apagados quando o servidor reinicia.

**Como testar:**
1. Escolha um produto e um tamanho e clique em **Adicionar ao carrinho**.
2. Em **Finalizar compra**, clique em **Preencher com dados de exemplo**.
3. Na tela de pagamento simulado, escolha **Aprovar** ou **Recusar**.
4. Veja o pedido no painel: `/admin.html`, senha `demo`.

| Checkout | Pagamento simulado | Painel de pedidos |
|---|---|---|
| ![Checkout](audax-portfolio/docs/checkout.png) | ![Pagamento simulado](audax-portfolio/docs/pagamento-demo.png) | ![Painel](audax-portfolio/docs/admin.png) |

---

## Funcionalidades

- **Vitrine** com filtro por categoria, seleção de tamanho e banner com vídeo
- **Carrinho** salvo no navegador (`localStorage`)
- **Checkout** com nome, e-mail, celular, CPF e endereço
  - máscaras de CPF, CEP e telefone
  - endereço preenchido automaticamente pelo CEP (API ViaCEP)
  - erros mostrados no campo exato
- **Validação no servidor**: CPF com dígito verificador, e-mail, telefone, CEP e UF
- **Pagamentos**: Mercado Pago (Pix, boleto, cartão) e Stripe (cartão), ou **simulado** no modo demonstração
- **Webhooks**: o pedido só vira "pago" quando o gateway confirma, e o estoque baixa uma única vez mesmo se o aviso chegar repetido
- **Estoque por tamanho**, com suporte a produtos de dropshipping
- **Painel administrativo**: pedidos, dados de entrega, status de envio e código de rastreio
- **Testes automatizados** com o test runner nativo do Node (`npm test`)

## Tecnologias

| Camada | Tecnologia |
|---|---|
| Servidor | Node.js 22+, Express |
| Banco de dados | SQLite embutido no Node (`node:sqlite`) |
| Front-end | HTML, CSS e JavaScript puros |
| Pagamentos | Mercado Pago (Checkout Pro), Stripe (Checkout) |
| Testes | `node:test` |
| Hospedagem | Render (plano gratuito) |

## Como funciona uma compra

```
Navegador                        Servidor (Express)                 Gateway
---------                        ------------------                 -------
carrinho + dados do cliente
POST /api/checkout  ──────────►  valida dados (validators.js)
{ método, itens, cliente }       busca preços no BANCO
                                 calcula frete
                                 salva pedido "pending"
                                 cria sessão de pagamento ────────► página de pagamento
◄──────── { url } ─────────────
redireciona para o gateway ───────────────────────────────────────► cliente paga
                                 webhook "pagou" ◄─────────────────┘
                                 confere e marca "paid",
                                 baixa o estoque
```

### Decisões de segurança

- **O preço nunca vem do navegador.** O front-end envia só `id`, `tamanho` e `quantidade`; o servidor busca o preço no banco.
- **Página de sucesso não prova pagamento.** Só o webhook do gateway marca o pedido como pago.
- **Webhook do Mercado Pago é conferido na API deles**, e o valor pago precisa bater com o total do pedido.
- **Webhook do Stripe tem a assinatura verificada**, e boleto só conta como pago quando é compensado.
- **Dados do cartão nunca passam pelo servidor**: o cliente digita no próprio gateway.
- **Token do admin comparado em tempo constante** (`crypto.timingSafeEqual`).
- **Textos escapados** antes de entrar no HTML (proteção contra XSS).
- **Segredos só no `.env`**, que fica fora do Git.

## Rodando localmente

Precisa do **Node.js 22.13 ou mais novo**. O projeto fica na pasta `audax-portfolio`.

```bash
cd audax-portfolio
npm install
cp .env.example .env     # no Windows: copy .env.example .env
npm run dev
```

Abra http://localhost:3000. O `.env.example` já vem com `DEMO_MODE=true`, então dá para testar a compra inteira sem nenhuma chave.

Testes:

```bash
npm test
```

### Pagamentos reais

Para usar Mercado Pago ou Stripe de verdade, coloque `DEMO_MODE=false` no `.env` e preencha as chaves (`MERCADO_PAGO_ACCESS_TOKEN`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) e um `ADMIN_TOKEN` longo. Em ambiente local, os webhooks precisam do Stripe CLI ou de um túnel como o ngrok.

### Publicando no Render

- **Root Directory:** `audax-portfolio`
- **Build Command:** `npm install`
- **Start Command:** `npm start`
- **Variáveis de ambiente:** `DEMO_MODE=true`, `NODE_VERSION=24`

## Estrutura

```
audax-portfolio/
├── server.js          rotas da API, webhooks e admin
├── checkout.js        regra da compra: valida, calcula, chama o gateway
├── validators.js      validação de CPF, e-mail, telefone, CEP e UF
├── db.js              tabelas, pedidos, estoque (SQLite)
├── products.json      catálogo inicial (fictício)
├── tests/             testes automatizados
└── public/
    ├── index.html, app.js              vitrine e carrinho
    ├── checkout.html, checkout.js      checkout
    ├── pagamento-demo.html             gateway simulado (modo demonstração)
    ├── sucesso.html, cancelado.html    retorno do pagamento
    ├── admin.html                      painel de pedidos
    └── styles.css                      identidade visual
```

## O que aprendi

- Montar uma API com Express e separar regra de negócio (`checkout.js`) das rotas (`server.js`)
- Modelar pedidos, itens e estoque por variação em SQL, com transações
- Por que validar tudo no servidor, mesmo já validando no navegador
- Como funcionam webhooks de pagamento e por que eles precisam ser idempotentes
- Escrever testes que isolam serviços externos com dependências falsas
- Publicar uma aplicação Node no Render a partir do GitHub

## Próximos passos

- Frete calculado por CEP (Melhor Envio)
- E-mail de confirmação e de rastreio
- Login de cliente com histórico de pedidos
- Página individual de produto

## Créditos

Desenvolvido por [Maria Fraga](https://github.com/maria-fraga).

Fotos dos produtos: [Unsplash](https://unsplash.com) (ilustrativas). Produtos, preços e fornecedor são fictícios.

## Licença

[MIT](audax-portfolio/LICENSE)
