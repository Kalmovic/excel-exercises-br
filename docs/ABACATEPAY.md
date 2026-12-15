# AbacatePay: como ligar os pagamentos

Faça tudo primeiro no **Modo Teste** (chave `abc_dev_...`) e repita em produção (chave `abc_prod_...`).
A URL da API é a mesma; quem decide o ambiente é a chave.

## Como funciona

| Plano | Na AbacatePay | Formas |
|---|---|---|
| Mensal | Checkout de **assinatura** (produto `pro-mensal-<centavos>`, ciclo mensal) | Cartão; renova sozinho, 3 tentativas a cada 2 dias |
| Anual | Checkout de **pagamento único** (produto `pro-anual-<centavos>`) | Pix ou cartão em até 12x |
| Empresa | Checkout de pagamento único gerado no admin (produto `empresas-<centavos>` × pessoas) | Pix, boleto (15 dias) ou cartão |

- Os produtos são criados sozinhos na primeira venda de cada ambiente. O preço está no `externalId`: mudar
  `PRECO` em `src/lib/site.ts` cria um produto novo (as assinaturas antigas continuam no preço antigo).
- Antes do checkout, o aluno informa **CPF/CNPJ e endereço** no `/assinar` (tabela `dados_fiscais`, só o servidor lê).
  O cliente é criado na AbacatePay com esses dados, e o checkout pula a etapa de cadastro.
- O aluno vira Pro **só pelo webhook**. A rota `/api/assinatura` deixa a assinatura como `pendente`.
- Cancelar a renovação (Minha conta) cancela a assinatura na AbacatePay; o tempo já pago continua valendo.
- Não usamos o Portal do cliente da AbacatePay: nele o reembolso é automático e sem prazo. Reembolsos
  (garantia de 7 dias) são feitos por você no painel.

## Trava do Modo Teste
Com a chave `abc_dev_` no site, o checkout tem o botão "Simular Pagamento". Para ninguém ganhar o Pro
assim, só contas com papel `admin` (tabela `perfis`) conseguem assinar, e o webhook só libera pagamento de
teste (`devMode`) para admin. Com a chave `abc_prod_`, vale para todos.

## E-mail de boas-vindas (Resend)
Na contratação (o anual pago ou a 1ª cobrança do mensal), o webhook manda pelo Resend o e-mail "Bem-vindo ao
Planilhês Pro" (`src/lib/emails/boas-vindas.ts`): plano e data, o que o Pro libera, a garantia e, se a nota foi
pedida, onde baixá-la (Minha conta → Notas fiscais). Renovações não recebem. Remetente
`Planilhês <nao-responda@planilhes.com.br>`; respostas vão para `contato@planilhes.com.br`.

Precisa de `RESEND_API_KEY` na Vercel (Production): no Resend, API Keys → Create API Key → permissão
**Sending access**, domínio `planilhes.com.br`. Sem a chave, nada é enviado e o resto funciona igual.

## 1. Chave da API
Integração → API → **Nova chave**, versão **v2**, com só estas permissões:
`PRODUCT:CREATE`, `PRODUCT:READ`, `CUSTOMER:CREATE`, `CHECKOUT:CREATE`, `CHECKOUT:READ`,
`SUBSCRIPTION:CREATE`, `SUBSCRIPTION:READ`, `SUBSCRIPTION:DELETE`, `WEBHOOK:CREATE`, `WEBHOOK:READ`.
Nunca marque `WITHDRAW:*`, `REFUND:*` nem `SUB_ACCOUNT:*`.

Vercel → Settings → Environment Variables: `ABACATEPAY_API_KEY` = a chave.

## 2. Webhook
Gere um secret: `openssl rand -hex 32`. Guarde em `ABACATEPAY_WEBHOOK_SECRET` na Vercel.

Integração → Webhooks → **Criar webhook**, versão **v2**, URL `https://planilhes.com.br/api/abacatepay/webhook`,
o mesmo secret e estes eventos:

| Evento | O que o site faz |
|---|---|
| `checkout.completed` | anual pago: libera 12 meses + 3 dias. Empresa (`metadata.organizacao_id`): ativa a licença. Emite a nota |
| `subscription.completed`, `subscription.renewed` | mensal pago: libera 1 mês + 5 dias (cobre as 3 novas tentativas de cobrança). Emite a nota |
| `subscription.payment_failed` | marca como atrasado (o acesso continua até a data paga) |
| `subscription.cancelled` | para de renovar; reembolso ou disputa cortam o acesso na hora |
| `checkout.refunded`, `checkout.lost` | reembolso ou disputa perdida: corta o acesso (ou cancela a licença da empresa) e a nota |

O webhook confere o secret (header `X-Webhook-Secret`) e a assinatura HMAC do corpo (`X-Webhook-Signature`).
Sem os dois, responde 401.

## 3. Marca do checkout
Loja → **Personalizar checkout**: botões `#16181d`, fundo `#f7f7f2`, tema claro, cantos médios, logo
`docs/marca/icone.png` (ou `docs/marca/logo.png`). Faça nos dois modos.

## 4. Produção
- Peça ao suporte a liberação de **assinaturas** e do **cartão** (no Modo Teste já funcionam).
- Boleto é usado só na cobrança de empresa; se não estiver liberado, o checkout sai só com Pix e cartão.
- Crie a chave e o webhook de novo com o Modo Teste desligado e troque as variáveis na Vercel.

## 5. Testar
- No Modo Teste, o botão final do checkout vira **Simular Pagamento**.
- Cartões: `4242 4242 4242 4242` aprovado; `4000 0000 0000 0002` recusado. Qualquer validade futura e CVV.
- Integração → Webhooks → **Ver Logs** mostra cada aviso e a resposta do site (tem que ser 200).

## Nota fiscal (NFS-e pelo Asaas)
A AbacatePay não emite NFS-e. A cada pagamento confirmado, o webhook pede a nota ao Asaas (`src/lib/nfse.ts`),
que registra na prefeitura. O aluno é cadastrado no Asaas **sem e-mail** (o Asaas manda a nota por e-mail a quem
tiver endereço, com a razão social da empresa, e o `notificationDisabled` não impede): ele baixa o PDF em
**Minha conta → Notas fiscais** (`/api/notas`). A empresa (licença B2B) recebe a nota no e-mail financeiro. Reembolso ou disputa cancelam a nota (no mensal, a do
último mês). Cada nota fica em `notas_fiscais` (status `emitida`, `sem_dados`, `erro`…).

- O tomador vem do **nosso banco**: `dados_fiscais` (aluno) ou `organizacoes` (empresa). Os avisos da
  AbacatePay trazem o CPF mascarado, por isso os dados são pedidos no `/assinar`.
- Dado recusado pela prefeitura (status `erro` na tabela) não é repetido: corrija e emita pelo painel do Asaas.
  Asaas fora do ar: o webhook responde 500 e a AbacatePay reenvia (a nota não sai duas vezes).

**Para ligar em produção:**
1. No Asaas (produção): **Notas Fiscais → Configurações → Portal Emissor = Portal Nacional** (o Rio usa o
   Emissor Nacional desde 2026; assim a Contabilizei importa as notas sozinha). Em Dados fiscais: inscrição
   municipal, Simples Nacional (regime de apuração "tributos federais e municipal pelo SN"), série e número
   inicial da DPS e o **certificado digital A1**.
2. Vercel → Environment Variables (valores confirmados pela Contabilizei e testados no sandbox):

   | Variável | Valor |
   |---|---|
   | `ASAAS_API_KEY` | chave de produção do Asaas |
   | `ASAAS_URL` | `https://api.asaas.com/v3` |
   | `NFSE_SERVICO_CODIGO` | `01.05.01` (licenciamento de uso de programa; item 01.05 do CNAE 6202-3/00) |
   | `NFSE_SERVICO_NOME` | `Licenciamento de uso de programa de computação` |
   | `NFSE_NBS` | `115062100` (SaaS; o código formata para `1.1506.21.00`) |
   | `NFSE_ISS` | `2.01` (parte do ISS no DAS; confira mês a mês em Contabilizei → Minhas alíquotas) |

   No Emissor Nacional vai só o código do serviço (`NFSE_SERVICO_CODIGO`), sem o `NFSE_SERVICO_ID`.
3. **Os dois no mesmo modo:** AbacatePay no Modo Teste com o sandbox do Asaas, produção com produção. O código
   confere (`devMode` do aviso × `ASAAS_URL`) e, se estiverem misturados, não emite nada e registra
   `nfse_modo_misturado` no log.
4. O certificado A1 vence em **17/03/2027**: renove antes e suba o novo no Asaas, senão a emissão para.
5. Sem essas variáveis, nada muda: o site cobra normalmente e não emite nota.

**Teste de ponta a ponta da nota** (aviso da AbacatePay no Modo Teste + sandbox do Asaas: emite, repete o
aviso, espera a prefeitura simulada autorizar e cancela como no reembolso):
```bash
NFSE_INTEGRACAO=1 ASAAS_API_KEY=... NFSE_SERVICO_CODIGO=01.05.01 NFSE_NBS=115062100 NFSE_ISS=2.01 npx vitest run src/lib/nfse.integracao.test.ts
```
