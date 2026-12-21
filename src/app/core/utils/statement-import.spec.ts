import { Transaction } from '../models/models';
import { parseDate, parseStatement } from './statement';
import { PlanRow, buildRows, matchManual, openInvoiceAfter, planImport, settleInvoice, splitOpenInvoice } from './statement-import';

// fatura de cartão inventada (lojas, valores e códigos fictícios) no formato do OFX do Nubank.
// Em aberto no banco: R$ 350,00 = compras de 18 a 20/12 (menos o seguro, que o pagamento de 17/12 já cobriu).
// Compras e tarifas do ciclo: R$ 648,49; pagamentos: R$ 798,49 = R$ 500,00 do saldo anterior + R$ 298,49.
const CARD_OFX = `OFXHEADER:100
DATA:OFXSGML
<OFX><SIGNONMSGSRSV1><SONRS><FI><ORG>NU PAGAMENTOS S.A.</ORG><FID>260</FID></FI></SONRS></SIGNONMSGSRSV1>
<CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>BRL<CCACCTFROM><ACCTID>cartao-1</CCACCTFROM>
<BANKTRANLIST><DTSTART>20261206000000[-3:BRT]<DTEND>20270106000000[-3:BRT]
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261220000000[-3:BRT]<TRNAMT>-30.00<FITID>c1<MEMO>Uber Uber *Trip Help.U</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261219000000[-3:BRT]<TRNAMT>-50.00<FITID>c2<MEMO>Bar do Exemplo</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261218000000[-3:BRT]<TRNAMT>-200.00<FITID>c3<MEMO>Loja Exemplo - Parcela 1/2</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261218000000[-3:BRT]<TRNAMT>-70.00<FITID>c4<MEMO>Pix no Crédito - FULANO DE TAL</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261218000000[-3:BRT]<TRNAMT>-6.99<FITID>c5<MEMO>Seguro Exemplo</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261217000000[-3:BRT]<TRNAMT>298.49<FITID>c6<MEMO>Pagamento recebido</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261216000000[-3:BRT]<TRNAMT>500.00<FITID>c7<MEMO>Pagamento recebido</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261216000000[-3:BRT]<TRNAMT>-27.50<FITID>rep<MEMO>Multa por fatura atrasada</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261216000000[-3:BRT]<TRNAMT>-5.00<FITID>rep<MEMO>IOF por fatura atrasada</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261216000000[-3:BRT]<TRNAMT>-99.00<FITID>c8<MEMO>Mercado*Mercadolivre</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261215000000[-3:BRT]<TRNAMT>-120.00<FITID>c9<MEMO>Limite convertido em saldo na sua conta do Nubank</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261214000000[-3:BRT]<TRNAMT>-500.00<FITID>rep<MEMO>Valor pendente do mês anterior</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261206000000[-3:BRT]<TRNAMT>-40.00<FITID>c10<MEMO>Camisaria Exemplo - Parcela 3/5</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL><BALAMT>-350.00<DTASOF>20270106000000[-3:BRT]</LEDGERBAL>
</CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;

const valid = new Set(['c_outros_d', 'c_outros_r', 'c_transporte', 'c_alimentacao', 'c_compras', 'c_dividas']);
const parsed = parseStatement(CARD_OFX, 'fatura.ofx');
const rowsOf = (isImported: (id: string) => boolean = () => false): PlanRow[] =>
  buildRows(parsed, { valid, learned: new Map(), userName: 'Beltrano Silva', isImported });
const rows = rowsOf();
const byDesc = (list: PlanRow[], text: string) => list.find((r) => r.description === text)!;
const ids = (list: Iterable<string>) => [...list].map((id) => id.split(':').pop()).sort();

describe('fatura do cartão (OFX)', () => {
  it('lê o saldo, o período e a conta; FITID repetido ganha sufixo', () => {
    expect(parsed.isCard).toBeTrue();
    expect(parsed.bankName).toBe('Nubank');
    expect(parsed.accountId).toBe('cartao-1');
    expect(parsed.balance).toEqual({ amount: -350, date: parseDate('2027-01-06') });
    expect(parsed.periodStart).toBe(parseDate('2026-12-06')!);
    expect(parsed.periodEnd).toBe(parseDate('2027-01-06')!);
    expect(parsed.lines.length).toBe(13);
    expect(ids(parsed.lines.filter((l) => /:rep/.test(l.importId)).map((l) => l.importId))).toEqual(['rep', 'rep#1', 'rep#2']);
    expect(new Set(parsed.lines.map((l) => l.importId)).size).toBe(13);
  });

  it('extrato sem LEDGERBAL não tem saldo', () => {
    const p = parseStatement(CARD_OFX.replace(/<LEDGERBAL>.*<\/LEDGERBAL>/, ''), 'fatura.ofx');
    expect(p.balance).toBeUndefined();
    expect(p.lines.length).toBe(13);
  });

  it('pagamentos e saldo anterior vêm desmarcados; compras e tarifas, não; parcela sai do nome', () => {
    const off = rows.filter((r) => r.reason).map((r) => `${r.reason} ${r.amount}`).sort();
    expect(off).toEqual(['pagamento de fatura 298.49', 'pagamento de fatura 500', 'saldo da fatura anterior -500']);
    expect(rows.filter((r) => r.selected).length).toBe(10);
    const loja = byDesc(rows, 'Loja Exemplo');
    expect(loja.installment).toEqual({ index: 1, total: 2 });
    expect(byDesc(rows, 'Camisaria Exemplo').installment).toEqual({ index: 3, total: 5 });
    expect(byDesc(rows, 'Pix no crédito para Fulano de Tal').categoryId).toBe('c_outros_d');
    expect(byDesc(rows, 'Mercado*Mercadolivre').categoryId).toBe('c_compras');
    expect(byDesc(rows, 'Multa por fatura atrasada').categoryId).toBe('c_dividas');
    expect(byDesc(rows, 'Limite convertido em saldo na sua conta do Nubank').categoryId).toBe('c_dividas');
  });

  it('extrato de conta não lê parcela no texto', () => {
    const conta = parseStatement(CARD_OFX.replace('<CREDITCARDMSGSRSV1>', '<BANKMSGSRSV1>').replace('<CCSTMTRS>', '<STMTRS>').replace('<CCACCTFROM>', '<BANKACCTFROM>'), 'extrato.ofx');
    expect(conta.isCard).toBeFalse();
    expect(buildRows(conta, { valid, learned: new Map(), isImported: () => false }).every((r) => !r.installment)).toBeTrue();
  });
});

describe('splitOpenInvoice / settleInvoice: o que a fatura aberta do banco ainda não pagou', () => {
  it('as compras mais novas ficam em aberto até somar o valor da fatura; no dia da divisa, escolhe pela soma', () => {
    const s = settleInvoice(rows, 350);
    // 18/12 tem três compras (200 + 70 + 6,99): só 200 + 70 completam os R$ 350 — o seguro já foi pago
    expect(ids(s.ids)).toEqual(['c10', 'c5', 'c8', 'c9', 'rep', 'rep#1']);
    expect(s.total).toBe(298.49);
    expect(s.leftover).toBe(0);
  });

  it('o saldo anterior e os pagamentos não entram na conta', () => {
    expect(settleInvoice(rows, 350).ids.has(parsed.lines.find((l) => l.importId.endsWith(':rep#2'))!.importId)).toBeFalse();
  });

  it('dá tolerância de centavos arredondados pelo banco', () => {
    const s = settleInvoice(rows, 350.03);
    expect(ids(s.ids)).toEqual(['c10', 'c5', 'c8', 'c9', 'rep', 'rep#1']);
    expect(s.leftover).toBe(0);
  });

  it('se o banco cobra mais do que as compras do arquivo, nada foi pago e a diferença é de outra fatura', () => {
    const s = settleInvoice(rows, 748.49); // 648,49 de compras + 100,00 que não está neste arquivo
    expect(s.ids.size).toBe(0);
    expect(s.leftover).toBe(100);
  });

  it('fatura zerada: tudo foi pago', () => {
    const s = settleInvoice(rows, 0);
    expect(s.ids.size).toBe(10);
    expect(s.total).toBe(648.49);
  });

  it('sem combinação exata no dia da divisa, usa a mais próxima e avisa a sobra', () => {
    const lines = [
      { importId: 'a', date: parseDate('2026-12-02')!, description: 'A', amount: -100 },
      { importId: 'b', date: parseDate('2026-12-01')!, description: 'B', amount: -40 },
      { importId: 'c', date: parseDate('2026-12-01')!, description: 'C', amount: -30 },
    ];
    const s = splitOpenInvoice(lines, 125); // sobram 25 para o dia 01: 30 chega mais perto que 40
    expect([...s.open].sort()).toEqual(['a', 'c']);
    expect(s.leftover).toBe(-5);
  });

  it('dia da divisa sem nenhuma compra que se aproxime: deixa o dia todo como pago', () => {
    const lines = [
      { importId: 'a', date: parseDate('2026-12-02')!, description: 'A', amount: -100 },
      { importId: 'b', date: parseDate('2026-12-01')!, description: 'B', amount: -500 },
    ];
    const s = splitOpenInvoice(lines, 103);
    expect([...s.open]).toEqual(['a']);
    expect(s.leftover).toBe(3);
  });
});

// ---------------- lançamentos que você já tinha ----------------

const base = { type: 'expense' as const, categoryId: 'c_outros_d', accountId: 'a1', paid: true, createdAt: '2026-12-01T00:00:00.000Z' };
const mk = (p: Partial<Transaction> & Pick<Transaction, 'id' | 'description' | 'amount' | 'date'>): Transaction => ({ ...base, ...p });
const day = (iso: string) => parseDate(iso)!;
const linha = (p: Partial<PlanRow> & Pick<PlanRow, 'importId' | 'date' | 'amount'>): PlanRow => ({ description: 'Linha', categoryId: null, selected: true, duplicate: false, reason: null, ...p });

describe('matchManual: lançamento seu que o extrato confirma', () => {
  const naK1 = { cardId: 'k1', accountId: 'a1' };

  it('mesmo valor e até 3 dias de diferença, no mesmo cartão', () => {
    const mine = [mk({ id: 't1', description: 'Café', amount: 12, date: day('2026-12-19'), cardId: 'k1' })];
    expect(matchManual([linha({ importId: 'x', date: day('2026-12-21'), amount: -12 })], mine, naK1).get('x')?.id).toBe('t1');
    expect(matchManual([linha({ importId: 'x', date: day('2026-12-23'), amount: -12 })], mine, naK1).size).toBe(0); // 4 dias
    expect(matchManual([linha({ importId: 'x', date: day('2026-12-19'), amount: -12.5 })], mine, naK1).size).toBe(0); // outro valor
  });

  it('não confunde cartão com conta, nem cartões diferentes, nem tipos', () => {
    const noCartao = mk({ id: 't1', description: 'Café', amount: 12, date: day('2026-12-19'), cardId: 'k1' });
    const naConta = mk({ id: 't2', description: 'Café', amount: 12, date: day('2026-12-19') });
    const l = [linha({ importId: 'x', date: day('2026-12-19'), amount: -12 })];
    expect(matchManual(l, [noCartao, naConta], naK1).get('x')?.id).toBe('t1');
    expect(matchManual(l, [noCartao, naConta], { accountId: 'a1' }).get('x')?.id).toBe('t2');
    expect(matchManual(l, [noCartao], { cardId: 'k2', accountId: 'a1' }).size).toBe(0);
    expect(matchManual([linha({ importId: 'x', date: day('2026-12-19'), amount: 12 })], [noCartao], naK1).size).toBe(0); // entrada × saída
  });

  it('ignora lançamentos que já vieram de um extrato', () => {
    const jaImportado = mk({ id: 't1', description: 'Café', amount: 12, date: day('2026-12-19'), cardId: 'k1', importId: 'ofx:1' });
    expect(matchManual([linha({ importId: 'x', date: day('2026-12-19'), amount: -12 })], [jaImportado], naK1).size).toBe(0);
  });

  it('linhas desmarcadas por motivo ou já importadas não procuram par', () => {
    const mine = [mk({ id: 't1', description: 'Café', amount: 12, date: day('2026-12-19'), cardId: 'k1' })];
    expect(matchManual([linha({ importId: 'x', date: day('2026-12-19'), amount: -12, reason: 'pagamento de fatura' })], mine, naK1).size).toBe(0);
    expect(matchManual([linha({ importId: 'x', date: day('2026-12-19'), amount: -12, duplicate: true })], mine, naK1).size).toBe(0);
  });

  it('um lançamento só vale para uma linha: a de data mais próxima; a outra vira lançamento novo', () => {
    const mine = [mk({ id: 't1', description: 'Uber', amount: 25, date: day('2026-12-19'), cardId: 'k1' })];
    const m = matchManual(
      [linha({ importId: 'longe', date: day('2026-12-21'), amount: -25 }), linha({ importId: 'perto', date: day('2026-12-19'), amount: -25 })],
      mine,
      naK1,
    );
    expect([...m.keys()]).toEqual(['perto']);
  });

  it('parcela só combina com a mesma parcela', () => {
    const mine = [mk({ id: 't1', description: 'Tênis', amount: 200, date: day('2026-12-19'), cardId: 'k1', installment: { group: 'g', index: 2, total: 2 } })];
    expect(matchManual([linha({ importId: 'x', date: day('2026-12-19'), amount: -200, installment: { index: 1, total: 2 } })], mine, naK1).size).toBe(0);
    expect(matchManual([linha({ importId: 'x', date: day('2026-12-19'), amount: -200, installment: { index: 2, total: 2 } })], mine, naK1).size).toBe(1);
    expect(matchManual([linha({ importId: 'x', date: day('2026-12-19'), amount: -200 })], mine, naK1).size).toBe(1); // a linha não diz a parcela
  });

  it('conta a pagar pendente que o extrato mostra paga é encontrada', () => {
    const boleto = mk({ id: 't1', description: 'Luz', amount: 150, date: day('2026-12-10'), paid: false });
    expect(matchManual([linha({ importId: 'x', date: day('2026-12-11'), amount: -150 })], [boleto], { accountId: 'a1' }).get('x')?.id).toBe('t1');
  });
});

// ---------------- plano de importação ----------------

const newId = (p: string) => `${p}_novo`;
const k1 = { id: 'k1' };
const cutoff = new Date(2026, 11, 21).getTime(); // início de 21/12: hoje é 20/12
const tenis = mk({ id: 't_tenis', description: 'Meu tênis', amount: 200, date: day('2026-12-19'), cardId: 'k1', installment: { group: 'g_tenis', index: 1, total: 2 } });
const tenis2 = mk({ id: 't_tenis2', description: 'Meu tênis', amount: 200, date: day('2027-01-19'), cardId: 'k1', installment: { group: 'g_tenis', index: 2, total: 2 } });
const camisaria2 = mk({ id: 't_cam2', description: 'Camisaria Exemplo', amount: 40, date: day('2026-11-06'), cardId: 'k1', invoicePaid: true, installment: { group: 'g_cam', index: 2, total: 5 } });
const mine = [tenis, tenis2, camisaria2];

describe('planImport: fatura do cartão', () => {
  const settled = settleInvoice(rows, 350);
  const plan = planImport({ rows, fileName: 'fatura.ofx', accountId: 'a1', card: k1, existing: mine, settled: settled.ids, newId });

  it('cria as compras novas no cartão; as já pagas entram quitadas e as de 18 a 20/12 ficam na fatura aberta', () => {
    const novas = plan.create.filter((t) => !t.notes?.startsWith('Parcela prevista'));
    expect(novas.length).toBe(9); // as 10 linhas marcadas menos a que já era sua (o tênis)
    expect(novas.every((t) => t.cardId === 'k1' && t.accountId === 'a1' && t.paid && t.notes === 'Importado de fatura.ofx')).toBeTrue();
    const paga = (d: string) => novas.find((t) => t.description === d)!.invoicePaid;
    expect(paga('Mercado*Mercadolivre')).toBeTrue();
    expect(paga('Seguro Exemplo')).toBeTrue();
    expect(paga('Camisaria Exemplo')).toBeTrue();
    expect(paga('Uber Uber *Trip Help.U')).toBeUndefined();
    expect(paga('Pix no crédito para Fulano de Tal')).toBeUndefined();
    expect(plan.stats).toEqual({ created: 9, linked: 1, ahead: 2, settled: 6, settledAmount: 298.49, aheadAmount: 80 });
  });

  it('não importa pagamento nem o saldo da fatura anterior', () => {
    expect(plan.create.some((t) => /Pagamento|pendente/i.test(t.description))).toBeFalse();
    expect(plan.create.reduce((s, t) => s + (t.invoicePaid ? t.amount : 0), 0)).toBeCloseTo(298.49, 2);
  });

  it('a linha que já era um lançamento seu vincula em vez de duplicar, com a data do banco', () => {
    expect(plan.patch).toEqual([
      { id: 't_tenis', set: { importId: parsed.lines.find((l) => l.importId.endsWith(':c3'))!.importId, paid: true, notes: 'Confirmado no extrato fatura.ofx', date: day('2026-12-18') } },
    ]);
    expect(plan.matches.size).toBe(1);
    expect(plan.create.some((t) => t.description === 'Loja Exemplo')).toBeFalse();
  });

  it('o vínculo mantém o que você escreveu e só troca a data quando o banco diz outro dia', () => {
    const mesmoDia = mk({ id: 't_bar', description: 'Meu bar', amount: 50, date: day('2026-12-19'), cardId: 'k1', notes: 'com a turma' });
    const p = planImport({ rows, fileName: 'fatura.ofx', accountId: 'a1', card: k1, existing: [mesmoDia], settled: settled.ids, newId });
    const set = p.patch.find((x) => x.id === 't_bar')!.set;
    expect(set.notes).toBe('com a turma · Confirmado no extrato fatura.ofx');
    expect('date' in set).toBeFalse();
  });

  it('cada linha diz o que vai acontecer com ela', () => {
    expect(plan.info.size).toBe(rows.length);
    const info = (desc: string) => plan.info.get(byDesc(rows, desc).importId)!;
    expect(info('Loja Exemplo').action).toBe('link');
    expect(info('Loja Exemplo').match?.id).toBe('t_tenis');
    expect(info('Uber Uber *Trip Help.U')).toEqual({ action: 'create', match: undefined, paid: false, ahead: 0 });
    expect(info('Camisaria Exemplo')).toEqual({ action: 'create', match: undefined, paid: true, ahead: 2 });
    const pagamento = rows.find((r) => r.reason === 'pagamento de fatura')!;
    expect(plan.info.get(pagamento.importId)?.action).toBe('skip');
  });

  it('a parcela continua a compra parcelada do cartão e cria as que faltam, mês a mês', () => {
    const cam = plan.create.filter((t) => t.installment?.group === 'g_cam');
    expect(cam.map((t) => t.installment!.index)).toEqual([3, 4, 5]);
    expect(cam.map((t) => t.amount)).toEqual([40, 40, 40]);
    const futuras = cam.filter((t) => t.installment!.index > 3).map((t) => new Date(t.date));
    expect(futuras.map((d) => `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`)).toEqual(['6/1/2027', '6/2/2027']);
    expect(cam.filter((t) => t.installment!.index > 3).every((t) => !t.invoicePaid && !t.importId)).toBeTrue();
  });

  it('parcela que você já lançou não é criada de novo', () => {
    expect(plan.create.some((t) => t.installment?.group === 'g_tenis')).toBeFalse(); // 2/2 já existe
  });

  it('compra parcelada nova abre um grupo novo', () => {
    const p = planImport({ rows: [linha({ importId: 'n1', date: day('2026-12-20'), amount: -90, description: 'Loja Nova', installment: { index: 1, total: 3 } })], fileName: 'f.ofx', accountId: 'a1', card: k1, existing: [], newId });
    expect(p.create.map((t) => `${t.installment!.group} ${t.installment!.index}/${t.installment!.total}`)).toEqual(['ig_novo 1/3', 'ig_novo 2/3', 'ig_novo 3/3']);
  });

  it('a fatura aberta do app fica igual à do banco', () => {
    expect(openInvoiceAfter(mine, plan, 'k1', cutoff)).toBe(350);
    // sem considerar os pagamentos, tudo fica em aberto
    const semPagar = planImport({ rows, fileName: 'fatura.ofx', accountId: 'a1', card: k1, existing: mine, newId });
    expect(openInvoiceAfter(mine, semPagar, 'k1', cutoff)).toBe(648.49);
  });

  it('linha desmarcada não entra e lançamento seu de outro cartão não conta', () => {
    const off = rows.map((r) => (r.description === 'Bar do Exemplo' ? { ...r, selected: false } : r));
    const p = planImport({ rows: off, fileName: 'fatura.ofx', accountId: 'a1', card: k1, existing: [mk({ id: 'o', description: 'Outro', amount: 999, date: day('2026-12-19'), cardId: 'k2' }), ...mine], settled: settled.ids, newId });
    expect(p.create.some((t) => t.description === 'Bar do Exemplo')).toBeFalse();
    expect(openInvoiceAfter([...mine, mk({ id: 'o', description: 'Outro', amount: 999, date: day('2026-12-19'), cardId: 'k2' })], p, 'k1', cutoff)).toBe(300);
  });

  it('lançamento seu que o banco já recebeu o pagamento passa a constar como pago', () => {
    const antiga = mk({ id: 't_antiga', description: 'Mercado Livre', amount: 99, date: day('2026-12-16'), cardId: 'k1' });
    const p = planImport({ rows, fileName: 'fatura.ofx', accountId: 'a1', card: k1, existing: [antiga], settled: settled.ids, newId });
    const set = p.patch.find((x) => x.id === 't_antiga')!.set;
    expect(set.invoicePaid).toBeTrue();
    expect(set.importId).toBeTruthy();
    expect(p.create.some((t) => t.description === 'Mercado*Mercadolivre')).toBeFalse();
  });
});

describe('planImport: importar de novo', () => {
  it('linhas já importadas são ignoradas; só as que o banco agora diz que foram pagas são atualizadas', () => {
    const imported = new Map(
      rows.filter((r) => r.selected).map((r, n) => [r.importId, mk({ id: `i${n}`, description: r.description, amount: -r.amount, date: r.date, cardId: 'k1', importId: r.importId })] as const),
    );
    const again = rowsOf((id) => imported.has(id));
    const settled = settleInvoice(again, 350);
    const p = planImport({ rows: again, fileName: 'fatura.ofx', accountId: 'a1', card: k1, existing: [...imported.values()], settled: settled.ids, newId });
    expect(p.create.length).toBe(0);
    expect(p.stats.linked).toBe(0);
    expect(p.patch.length).toBe(6); // as seis compras que estavam em aberto e agora constam pagas
    expect(p.patch.every((x) => x.set.invoicePaid === true && Object.keys(x.set).length === 1)).toBeTrue();
    expect(p.stats.settled).toBe(6);
    expect(p.stats.settledAmount).toBe(298.49);
    expect([...p.info.values()].filter((i) => i.action === 'update').length).toBe(6);
    // já constam pagas: nada a atualizar
    const quitadas = [...imported.values()].map((t) => (settled.ids.has(t.importId!) ? { ...t, invoicePaid: true } : t));
    expect(planImport({ rows: again, fileName: 'fatura.ofx', accountId: 'a1', card: k1, existing: quitadas, settled: settled.ids, newId }).patch.length).toBe(0);
  });
});

describe('planImport: extrato de conta', () => {
  it('cria lançamentos na conta, sem cartão, e confirma lançamentos seus pendentes', () => {
    const boleto = mk({ id: 't_luz', description: 'Luz', amount: 150, date: day('2026-12-10'), paid: false });
    const linhas = [
      linha({ importId: 'n1', date: day('2026-12-11'), amount: -150, description: 'Enel' }),
      linha({ importId: 'n2', date: day('2026-12-12'), amount: 800, description: 'Pix de Cliente' }),
    ];
    const p = planImport({ rows: linhas, fileName: 'conta.ofx', accountId: 'a1', existing: [boleto], newId });
    expect(p.patch).toEqual([{ id: 't_luz', set: { importId: 'n1', paid: true, notes: 'Confirmado no extrato conta.ofx', date: day('2026-12-11') } }]);
    expect(p.create.length).toBe(1);
    expect(p.create[0]).toEqual(jasmine.objectContaining({ type: 'income', amount: 800, accountId: 'a1', cardId: undefined, categoryId: 'c_outros_r', importId: 'n2' }));
    expect(p.stats).toEqual({ created: 1, linked: 1, ahead: 0, settled: 0, settledAmount: 0, aheadAmount: 0 });
  });
});
