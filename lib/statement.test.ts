// Testes da importação de extratos. Rode com:  npm run test:statement
import { findCategory, isDuplicate, looksLikeTransfer, matchRule, normalizePattern, suggestPattern, parseDay, parseMoney, parseStatement, suggestCategory } from "./statement.ts";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? "OK  " : "FAIL", name, ok ? "" : `\n     veio     ${JSON.stringify(got)}\n     esperado ${JSON.stringify(want)}`);
};

eq("valores", ["1.234,56", "-45,90", "R$ -1.234,56", "(45,90)", "-45.90", "1,234.56", "50", "12,00 D", "x"].map(parseMoney),
  [1234.56, -45.9, -1234.56, -45.9, -45.9, 1234.56, 50, -12, null]);
eq("datas", ["03/12/2026", "3/12/26", "2026-12-03", "20261203120000[-3:BRT]", "31/02/2026", "abc"].map(parseDay),
  ["2026-12-03", "2026-12-03", "2026-12-03", "2026-12-03", null, null]);

const ofx = `OFXHEADER:100
DATA:OFXSGML
CHARSET:1252
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261201100000[-3:BRT]<TRNAMT>-109.90<FITID>1<MEMO>Pagamento de boleto - VIVO
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261202<TRNAMT>4800.00<FITID>2<NAME>EMPRESA LTDA<MEMO>Salário
</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261202<TRNAMT>-286,40<FITID>3<MEMO>Compra no débito - SUPERMERCADO BOM PRECO</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
eq("OFX", parseStatement(ofx), { format: "ofx", lines: [
  { date: "2026-12-01", description: "Pagamento de boleto - VIVO", amount: -109.9 },
  { date: "2026-12-02", description: "EMPRESA LTDA - Salário", amount: 4800 },
  { date: "2026-12-02", description: "Compra no débito - SUPERMERCADO BOM PRECO", amount: -286.4 },
], positiveIsExpense: false });

const nubankConta = `Data,Valor,Identificador,Descrição
01/12/2026,-109.90,abc,Pagamento de boleto efetuado - VIVO
02/12/2026,4800.00,def,"Transferência recebida pelo Pix - EMPRESA LTDA, CNPJ"
02/12/2026,-1500.00,ghi,Pagamento de fatura`;
eq("CSV Nubank conta", parseStatement(nubankConta).lines.map(l => [l.date, l.amount, l.description]), [
  ["2026-12-01", -109.9, "Pagamento de boleto efetuado - VIVO"],
  ["2026-12-02", 4800, "Transferência recebida pelo Pix - EMPRESA LTDA, CNPJ"],
  ["2026-12-02", -1500, "Pagamento de fatura"],
]);

const nubankCartao = `date,title,amount
2026-11-28,Ifood *Restaurante,45.90
2026-11-29,Uber *Trip,18.30
2026-11-30,Pagamento recebido,-1500.00`;
const card = parseStatement(nubankCartao);
eq("CSV Nubank cartão", [card.positiveIsExpense, card.lines.length, card.lines[0]], [true, 3, { date: "2026-11-28", description: "Ifood *Restaurante", amount: 45.9 }]);

const itau = `Extrato Conta Corrente
Agência 1234 Conta 56789-0

Data;Lançamento;Ag./Origem;Valor (R$);Saldo (R$)
30/11/2026;SALDO ANTERIOR;;;1.000,00
01/12/2026;PIX TRANSF JOAO SILVA;;-150,00;850,00
02/12/2026;REND PAGO APLIC AUT MAIS;;1,23;851,23
03/12/2026;SALDO DO DIA;;;851,23`;
eq("CSV Itaú (cabeçalho no meio, ;)", parseStatement(itau).lines, [
  { date: "2026-12-01", description: "PIX TRANSF JOAO SILVA", amount: -150 },
  { date: "2026-12-02", description: "REND PAGO APLIC AUT MAIS", amount: 1.23 },
]);

const entradaSaida = `Data;Histórico;Entrada;Saída
01/12/2026;Depósito;500,00;
02/12/2026;Farmácia;;35,50`;
eq("CSV com Entrada/Saída", parseStatement(entradaSaida).lines.map(l => l.amount), [500, -35.5]);

let err = "";
try { parseStatement("nome;idade\nana;30"); } catch (e) { err = (e as Error).message; }
eq("CSV sem data", err, "Não achei a linha de títulos do extrato (com a coluna Data).");

eq("parece transferência", ["Pagamento de fatura", "Pagamento recebido", "Aplicação RDB", "Uber *Trip"].map(looksLikeTransfer), [true, true, true, false]);

const cats = [
  { id: "ali", name: "Alimentação", kind: "expense" as const }, { id: "tra", name: "Transporte", kind: "expense" as const },
  { id: "mor", name: "Moradia", kind: "expense" as const }, { id: "out", name: "Outros", kind: "expense" as const },
  { id: "pet", name: "Pet", kind: "expense" as const },
  { id: "sal", name: "Salário", kind: "income" as const }, { id: "oin", name: "Outros", kind: "income" as const },
];
const past = [{ title: "Petshop Amigo Fiel", categoryId: "pet", kind: "expense" as const }];
eq("categorias sugeridas", [
  suggestCategory("Ifood *Restaurante", "expense", cats, past),
  suggestCategory("Uber *Trip", "expense", cats, past),
  suggestCategory("Pagamento de boleto - VIVO", "expense", cats, past),
  suggestCategory("PETSHOP AMIGO FIEL LTDA", "expense", cats, past),
  suggestCategory("Coisa estranha", "expense", cats, past),
  suggestCategory("EMPRESA LTDA - Salário", "income", cats, past),
], ["ali", "tra", "mor", "pet", "out", "sal"]);

const existing = [{ date: "2026-12-02", amount: 286.4, kind: "expense" as const, accountId: "nu" }];
eq("duplicados", [
  isDuplicate({ date: "2026-12-02", amount: 286.4, kind: "expense" }, existing, "nu"),
  isDuplicate({ date: "2026-12-02", amount: 286.4, kind: "expense" }, existing, "inter"),
  isDuplicate({ date: "2026-12-02", amount: 286.41, kind: "expense" }, existing, "nu"),
], [true, false, false]);

eq("texto sugerido para regra", [
  "Compra no débito - SUPERMERCADO BOM PRECO", "Pix recebido - Maria Conceição", "Uber *Trip", "Transferência recebida pelo Pix - EMPRESA LTDA, CNPJ",
  "EMPRESA LTDA - Salário", "PIX TRANSF JOAO SILVA 02/12", "Pagamento de boleto - VIVO", "Netflix.com", "Pagamento de fatura",
].map(suggestPattern), ["supermercado bom preco", "maria conceicao", "uber", "empresa ltda", "empresa ltda", "joao silva", "vivo", "netflix.com", "pagamento de fatura"]);

const rules = [
  { pattern: "uber", kind: "expense" as const, categoryId: "tra" },
  { pattern: "uber eats", kind: "expense" as const, categoryId: "ali" },
  { pattern: "pagamento de fatura", kind: "expense" as const, categoryId: null },
  { pattern: normalizePattern("  JOÃO   Silva "), kind: "income" as const, categoryId: "sal" },
];
eq("regras", [
  matchRule("UBER *TRIP", "expense", rules)?.categoryId,
  matchRule("Uber Eats *Pedido", "expense", rules)?.categoryId,
  matchRule("Pagamento de fatura", "expense", rules)?.categoryId,
  matchRule("Pix recebido - Joao  Silva", "income", rules)?.categoryId,
  matchRule("Pix enviado - João Silva", "expense", rules),
  matchRule("Ifood", "expense", rules),
], ["tra", "ali", null, "sal", null, null]);

const hist = [
  { title: "Mercado Central", categoryId: "ali", kind: "expense" as const },
  { title: "Mercado Central", categoryId: "ali", kind: "expense" as const },
  { title: "Central de Pets", categoryId: "pet", kind: "expense" as const },
];
eq("categoria ao digitar", [
  findCategory("uber", "expense", cats, hist, rules),
  findCategory("mercado central", "expense", cats, hist),
  findCategory("Central", "expense", cats, hist),
  findCategory("Netflix", "expense", cats, hist),
  findCategory("Ifood", "expense", cats, hist),
  findCategory("xyz qualquer", "expense", cats, hist),
  findCategory("ab", "expense", cats, hist),
], [{ id: "tra", source: "rule", pattern: "uber" }, { id: "ali", source: "history" }, { id: "ali", source: "history" }, null, { id: "ali", source: "keyword" }, null, null]);

if (failed) process.exit(1);
