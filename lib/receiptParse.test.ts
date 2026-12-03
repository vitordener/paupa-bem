// Testes do leitor de comprovantes. Rode com:  npm run test:receipt
import { parseReceipt, type ReceiptGuess } from "./receiptParse.ts";

const TODAY = "2026-12-03";
const cases: [string, string, ReceiptGuess][] = [
  ["cupom fiscal", `DROGARIA SAO JOAO LTDA
CNPJ: 12.345.678/0001-90
AV GOIAS, 1234 - CENTRO - GOIANIA GO
EXTRATO No. 012345 DO CUPOM FISCAL ELETRONICO - SAT
# COD DESC QTD UN VL UN R$ VL ITEM R$
1 789100 DIPIRONA 500MG 1 UN 12,90 12,90
2 789200 PROTETOR SOLAR 1 UN 33,00 33,00
Subtotal R$ 45,90
Desconto R$ 0,00
TOTAL R$ 45,90
Dinheiro 50,00
Troco R$ 4,10
Tributos aprox. Lei 12.741 R$ 8,12
03/12/2026 14:22:10`, { amount: 45.9, date: "2026-12-03", merchant: "Drogaria Sao Joao Ltda" }],
  ["pix", `Comprovante de transferência
02 DEZ 2026 - 18:40:12
Valor
R$ 1.250,00
Tipo de transferência
Pix
Destino
Nome
JOSE CARLOS DA SILVA
CPF •••.456.789-••
Instituição
BANCO DO BRASIL`, { amount: 1250, date: "2026-12-02", merchant: "Jose Carlos da Silva" }],
  ["maquininha", `SUPERMERCADO BOM PRECO
VIA CLIENTE
CREDITO A VISTA
************1234
VALOR APROVADO: R$ 286,40
01/12/26 10:11`, { amount: 286.4, date: "2026-12-01", merchant: "Supermercado Bom Preco" }],
  ["OCR com O no lugar de 0", `PADARIA PAO QUENTE
CNPJ 11.111.111/0001-11
ITENS 3
VALOR A PAGAR R$ 1O,5O
O3/12/2O26`, { amount: 10.5, date: "2026-12-03", merchant: "Padaria Pao Quente" }],
  ["data futura ignorada", `LOJA XPTO
Total 1.234,56
Validade 10/10/2030
Emissão 28/11/2026`, { amount: 1234.56, date: "2026-11-28", merchant: "Loja Xpto" }],
  ["boleto por extenso", `Pagamento efetuado em 3 de dezembro de 2026
Beneficiário: ENEL DISTRIBUICAO GOIAS
Valor do pagamento R$ 189,73`, { amount: 189.73, date: "2026-12-03", merchant: "Enel Distribuicao Goias" }],
  ["nada legível", `~~ .. ##
1 2 3`, { amount: null, date: null, merchant: null }],
];

let failed = 0;
for (const [name, text, want] of cases) {
  const got = parseReceipt(text, TODAY);
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? "OK  " : "FAIL", name, ok ? "" : `\n     veio     ${JSON.stringify(got)}\n     esperado ${JSON.stringify(want)}`);
}
if (failed) process.exit(1);
