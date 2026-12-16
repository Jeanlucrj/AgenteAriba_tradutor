'use strict'
// Public, generic guidance only. Never embed customer or meeting data here.
const guides = [
  ['Integração',/\bcig\b|cxml|idoc|integration|integracao|interface|payload|s\/4|middleware/,
    'Which document failed, and when? Let’s trace the same message across the source, integration layer and destination before we retry.',
    'Qual documento falhou e em que horário? Vamos rastrear a mesma mensagem na origem, na integração e no destino antes de tentar novamente.',
    ['ID e horário da mensagem','Última etapa concluída','Erro retornado pelo destino']],
  ['Faturas',/invoice|fatura|nota fiscal|divergencia|reconciliation|mismatch/,
    'Let’s compare the invoice with the order and the receipt, if required. Which line shows a difference in price, quantity or tax?',
    'Vamos comparar a fatura com o pedido e, se exigido, o recebimento. Em qual linha há diferença de preço, quantidade ou imposto?',
    ['Referência do pedido','Linha divergente','Tolerância aplicada']],
  ['Aprovações',/aprov|approv|workflow|al[cç]ada|pending|pendente/,
    'Who is the current approver? Let’s check the approval history, the rule that selected this step and any active delegation.',
    'Quem deve aprovar agora? Vamos conferir o histórico de aprovação, a regra que definiu essa etapa e possíveis delegações.',
    ['Etapa atual','Regra de alçada','Responsável e substituto']],
  ['Pedidos',/purchase order|pedido|\bpo\b|orden de compra|commande|order confirmation/,
    'Could you share the purchase order number and version? I’ll check approval, the supplier account and the delivery status before suggesting a resend.',
    'Pode informar o número e a versão do pedido? Vou conferir a aprovação, a conta do fornecedor e o status de entrega antes de sugerir um reenvio.',
    ['Número e versão','Aprovação','Destino e status de envio']],
  ['Catálogos',/catalog|punch.?out|carrinho|shopping cart/,
    'Does the issue occur when opening the catalog or when returning the cart? Let’s reproduce it with the affected user and compare access and item details.',
    'O problema ocorre ao abrir o catálogo ou ao retornar o carrinho? Vamos reproduzir com o usuário afetado e comparar o acesso e os dados dos itens.',
    ['Catálogo e usuário','Etapa da falha','Unidade e moeda']],
  ['Fornecedores',/supplier|vendor|fornecedor|\bslp\b|onboarding|anid|qualifica/,
    'Is the supplier blocked during registration, qualification or synchronization with the ERP? Let’s identify the last completed step and the pending action.',
    'O bloqueio ocorre no cadastro, na qualificação ou na sincronização com o ERP? Vamos identificar a última etapa concluída e a ação pendente.',
    ['Identificador do fornecedor','Status no Ariba e no ERP','Responsável pela pendência']],
  ['Sourcing',/sourcing|\brf[xpiq]\b|cotacao|licitacao|leilao|bidder|event[o ]/,
    'Which event and round are we reviewing? Let’s check the deadline, the invited participants and the submission status.',
    'Qual evento e rodada estamos analisando? Vamos verificar o prazo, os participantes convidados e o status das propostas.',
    ['Evento e rodada','Prazo e fuso horário','Participantes']],
  ['Contratos',/contract|contrato|clausula|aditivo/,
    'Which contract version is in effect? Let’s review its validity dates, amendments and remaining balance before linking it to the purchase.',
    'Qual versão do contrato está em vigor? Vamos conferir a vigência, os aditivos e o saldo antes de vinculá-lo à compra.',
    ['Versão vigente','Aditivos','Saldo disponível']],
  ['Requisições',/requisition|requisic(ao|oes)|\bpr\b|cost center|centro de custo/,
    'Can we review the requisition line and its accounting details? Let’s confirm the cost center, the budget check and the approval status.',
    'Podemos revisar a linha da requisição e os dados contábeis? Vamos confirmar o centro de custo, a verificação de orçamento e a aprovação.',
    ['Linha da requisição','Centro de custo','Orçamento e aprovação']]
]
function guideFor(text){
  const normalized=text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  return guides.find(g=>g[1].test(normalized))
}
if(typeof module!=='undefined')module.exports=guideFor
