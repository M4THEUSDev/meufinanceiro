import { guessCategory, isLikelyTransfer, isOwnName, parseAmount, parseDate, parseInstallment, parsePix, parseStatement, tidyDescription, transferReason } from './statement';

const OFX = `OFXHEADER:100
DATA:OFXSGML
<OFX><SIGNONMSGSRSV1><SONRS><FI><ORG>Itau</ORG></FI></SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>0341<ACCTID>12345-6</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261105120000[-3:BRT]<TRNAMT>-23.40<FITID>A1<MEMO>UBER *TRIP</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261105<TRNAMT>8650.00<FITID>A2<MEMO>SALARIO ACME LTDA</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

describe('statement import', () => {
  it('lê OFX do Itaú', () => {
    const p = parseStatement(OFX, 'extrato.ofx');
    expect(p.format).toBe('ofx');
    expect(p.bankName).toBe('Itaú');
    expect(p.lines.length).toBe(2);
    expect(p.lines[0].amount).toBe(-23.4);
    expect(p.lines[0].description).toBe('UBER *TRIP');
    expect(new Date(p.lines[0].date).getDate()).toBe(5);
  });

  it('lê CSV da conta Nubank', () => {
    const csv = 'Data,Valor,Identificador,Descrição\n05/11/2026,-58.90,abc-1,Compra no débito - iFood\n04/11/2026,1200.00,abc-2,Transferência recebida pelo Pix - Cliente';
    const p = parseStatement(csv, 'NU_2026.csv');
    expect(p.format).toBe('nubank-conta');
    expect(p.isCard).toBeFalse();
    expect(p.lines.map((l) => l.amount)).toEqual([-58.9, 1200]);
    expect(p.lines[0].importId).toBe('nuconta:abc-1');
  });

  it('lê CSV do cartão Nubank (compra positiva vira saída)', () => {
    const csv = 'date,title,amount\n2026-11-05,Netflix.Com,44.90\n2026-11-06,Pagamento recebido,-500.00';
    const p = parseStatement(csv);
    expect(p.format).toBe('nubank-cartao');
    expect(p.isCard).toBeTrue();
    expect(p.lines[0].amount).toBe(-44.9);
    expect(isLikelyTransfer(p.lines[1].description)).toBeTrue();
  });

  it('interpreta valores e datas brasileiros', () => {
    expect(parseAmount('1.234,56')).toBe(1234.56);
    expect(parseAmount('-23.40')).toBe(-23.4);
    expect(parseAmount('(5,00)')).toBe(-5);
    expect(new Date(parseDate('26/11/2026')!).getMonth()).toBe(10);
  });

  it('categoriza por palavras-chave e pelo histórico', () => {
    const valid = new Set(['c_transporte', 'c_alimentacao', 'c_salario', 'c_pets']);
    expect(guessCategory('UBER *TRIP', -23.4, valid, new Map())).toBe('c_transporte');
    expect(guessCategory('SALARIO ACME', 8650, valid, new Map())).toBe('c_salario');
    expect(guessCategory('Loja do Zé', -10, valid, new Map([['e:loja', 'c_pets']]))).toBe('c_pets');
  });
});

describe('tidyDescription', () => {
  it('remove prefixos do Nubank e resume o Pix', () => {
    expect(tidyDescription('Compra no débito - Padaria Real')).toBe('Padaria Real');
    expect(tidyDescription('Transferência recebida pelo Pix - JOAO')).toBe('Pix de Joao');
  });

  it('arruma nomes em MAIÚSCULAS e mantém siglas e nomes já escritos normalmente', () => {
    expect(tidyDescription('Compra no débito - CK - MARIA LIMA')).toBe('CK - Maria Lima');
    expect(tidyDescription('P J PADARIA BOM PAO E CIA')).toBe('P J Padaria Bom Pao e Cia');
    expect(tidyDescription('MP *LOJINHA')).toBe('MP *Lojinha');
    expect(tidyDescription('HortifrutiExemplo')).toBe('HortifrutiExemplo');
  });

  it('limita a descrição a 80 caracteres', () => {
    const t = tidyDescription(`Compra no débito - ${'ABCDEFGHI '.repeat(20)}`);
    expect(t.length).toBeLessThanOrEqual(80);
    expect(t.endsWith('…')).toBeTrue();
  });
});

// extrato Nubank inventado (nomes, documentos e contas fictícios) no mesmo formato do OFX real
const NUBANK_OFX = `OFXHEADER:100
DATA:OFXSGML
<OFX><SIGNONMSGSRSV1><SONRS><FI><ORG>NU PAGAMENTOS S.A.</ORG><FID>260</FID></FI></SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>0260<ACCTID>11111111-1</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261202000000[-3:BRT]<TRNAMT>-150.00<FITID>n1<MEMO>Transferência enviada pelo Pix - LOJA EXEMPLO LTDA - 12.345.678/0001-99 - BCO EXEMPLO S.A. (0001) Agência: 1 Conta: 1234-5</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261202000000[-3:BRT]<TRNAMT>500.00<FITID>n2<MEMO>Transferência recebida pelo Pix - MARIA SOUZA LIMA - •••.123.456-•• - NU PAGAMENTOS - IP (0260) Agência: 1 Conta: 2222222-2</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261203000000[-3:BRT]<TRNAMT>-200.00<FITID>n3<MEMO>Transferência enviada pelo Pix - ANA PAULA COSTA - •••.987.654-•• - BCO EXEMPLO S.A. (0001) Agência: 2 Conta: 5555-5</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261204000000[-3:BRT]<TRNAMT>1000.00<FITID>n4<MEMO>Transferência Recebida - 12.345.678 ANA PAULA COSTA - 12.345.678/0001-10 - NU PAGAMENTOS - IP (0260) Agência: 1 Conta: 3333333-3</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261205000000[-3:BRT]<TRNAMT>-80.00<FITID>n5<MEMO>Transferência enviada pelo Pix - FUNDO DE INVESTIMENTO EM DIREITOS CREDITORIOS EXEMPLO DE RESPONSABILIDADE LIMITADA - 11.222.333/0001-44 - BANCO EXEMPLO (0002) Agência: 3 Conta: 4444-4</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261206000000[-3:BRT]<TRNAMT>30.00<FITID>n6<MEMO>Valor adicionado na conta por cartão de crédito - Valor adicionado para Pix no Crédito</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261206000000[-3:BRT]<TRNAMT>-30.00<FITID>n6:reversal<MEMO>Transferência enviada pelo Pix - JOAO PEREIRA - •••.111.222-•• - BCO EXEMPLO S.A. (0001) Agência: 1 Conta: 6666-6</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261207000000[-3:BRT]<TRNAMT>-10.00<FITID>n7:reversal<MEMO>Transferência enviada pelo Pix - JOAO PEREIRA - •••.111.222-•• - BCO EXEMPLO S.A. (0001) Agência: 1 Conta: 6666-6</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261208000000[-3:BRT]<TRNAMT>-300.00<FITID>n8<MEMO>Pagamento de fatura</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261209000000[-3:BRT]<TRNAMT>-12.50<FITID>n9<MEMO>Compra no débito - PADARIA EXEMPLO</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261210000000[-3:BRT]<TRNAMT>-40.00<FITID>n10<MEMO>Transferência enviada pelo Pix - ANA COSTA - •••.555.666-•• - BCO EXEMPLO S.A. (0001) Agência: 1 Conta: 7777-7</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

describe('Pix e transferências (extrato Nubank)', () => {
  const parsed = parseStatement(NUBANK_OFX, 'NU.ofx');
  const byId = new Map(parsed.lines.map((l) => [l.importId, l]));
  const line = (fitid: string) => parsed.lines.find((l) => l.importId.endsWith(`:${fitid}`))!;
  const why = (fitid: string, userName = 'Ana Paula Costa') => transferReason(line(fitid), { userName, byId });
  const title = (fitid: string, userName = 'Ana Paula Costa') => tidyDescription(line(fitid).description, userName);
  const valid = new Set(['c_transporte', 'c_alimentacao', 'c_dividas']);

  it('lê todas as linhas do extrato', () => {
    expect(parsed.bankName).toBe('Nubank');
    expect(parsed.lines.length).toBe(11);
  });

  it('resume o Pix: só o nome da outra parte, sem CPF, CNPJ, banco, agência e conta', () => {
    expect(title('n1')).toBe('Pix para Loja Exemplo Ltda');
    expect(title('n2')).toBe('Pix de Maria Souza Lima');
    expect(title('n5')).toBe('Pix para Fundo de Investimento em Direitos Creditorios Exemplo');
    expect(title('n6')).toBe('Valor adicionado por cartão');
  });

  it('parsePix: direção, nome sem número de MEI e tipo do documento', () => {
    expect(parsePix(line('n1').description)).toEqual({ out: true, name: 'LOJA EXEMPLO LTDA', doc: 'cnpj' });
    expect(parsePix(line('n2').description)).toEqual({ out: false, name: 'MARIA SOUZA LIMA', doc: 'cpf' });
    expect(parsePix(line('n4').description)).toEqual({ out: false, name: 'ANA PAULA COSTA', doc: 'cnpj' });
    expect(parsePix('Transferência enviada pelo Pix - FULANO TAL (Transferência enviada)')).toEqual({ out: true, name: 'FULANO TAL', doc: null });
    expect(parsePix('Transferência recebida - 99 TAXIS LTDA - 11.222.333/0001-44 - BANCO X')?.name).toBe('99 TAXIS LTDA');
    expect(parsePix('Compra no débito - PADARIA EXEMPLO')).toBeNull();
  });

  it('Pix para você mesmo vem desmarcado; o do seu CNPJ e o de outras pessoas, não', () => {
    expect(why('n3')).toBe('entre suas contas');
    expect(why('n4')).toBeNull();
    expect(title('n4')).toBe('Pix de Ana Paula Costa (PJ)');
    expect(why('n2')).toBeNull();
    expect(why('n1')).toBeNull();
  });

  it('com sobrenome no perfil, homônimo não é confundido com você', () => {
    expect(why('n10')).toBeNull();
    expect(why('n10', 'Ana')).toBe('entre suas contas'); // só o primeiro nome: não dá para distinguir
    expect(why('n3', '')).toBeNull(); // sem nome no perfil, nada é presumido
  });

  it('isOwnName ignora acentos, maiúsculas e conectivos', () => {
    expect(isOwnName('JOSE ANDRE DA SILVA', 'José André Silva')).toBeTrue();
    expect(isOwnName('MARIA SOUZA LIMA', 'Maria de Souza Lima')).toBeTrue();
    expect(isOwnName('MARIA LIMA', 'Maria Souza Lima')).toBeFalse();
    expect(isOwnName('MARIA', undefined)).toBeFalse();
  });

  it('Pix no crédito: o valor adicionado e o Pix de volta são desmarcados; sem o par, não', () => {
    expect(why('n6')).toBe('Pix no crédito');
    expect(why('n6:reversal')).toBe('Pix no crédito');
    expect(why('n7:reversal')).toBeNull();
  });

  it('pagamento de fatura e aplicações continuam desmarcados; pagamento a fundo de direitos creditórios, não', () => {
    expect(why('n8')).toBe('pagamento de fatura');
    expect(transferReason({ ...line('n9'), description: 'Aplicação RDB' })).toBe('aplicação ou resgate');
    expect(why('n5')).toBeNull();
    expect(isLikelyTransfer(line('n5').description)).toBeFalse();
    expect(isLikelyTransfer('Resgate RDB')).toBeTrue();
  });

  it('a categoria sai do nome, não dos números do documento', () => {
    // o CNPJ de n1 termina em 99, o que antes virava "Transporte"
    expect(guessCategory(line('n1').description, -150, valid, new Map())).toBeNull();
    expect(guessCategory(title('n1'), -150, valid, new Map())).toBeNull();
    expect(guessCategory('99 POP *VIAGEM', -20, valid, new Map())).toBe('c_transporte');
    expect(guessCategory('99app *99app', -20, valid, new Map())).toBe('c_transporte');
    expect(guessCategory(title('n5'), -80, valid, new Map())).toBe('c_dividas');
    expect(guessCategory(title('n9'), -12.5, valid, new Map())).toBe('c_alimentacao');
  });

  it('o histórico de categorias continua valendo para o Pix com o nome limpo', () => {
    const learned = new Map([['e:loja exemplo', 'c_alimentacao']]);
    expect(guessCategory(title('n1'), -150, valid, learned)).toBe('c_alimentacao');
  });
});

describe('fatura do cartão: descrições, parcelas e categorias', () => {
  it('parseInstallment lê "Parcela x/y" e devolve o nome sem a parcela', () => {
    expect(parseInstallment('Loja Exemplo - Parcela 3/5')).toEqual({ name: 'Loja Exemplo', index: 3, total: 5 });
    expect(parseInstallment('Loja Exemplo Parcela 2 de 10')).toEqual({ name: 'Loja Exemplo', index: 2, total: 10 });
    expect(parseInstallment('Ec *Loja - Parc. 1/12')).toEqual({ name: 'Ec *Loja', index: 1, total: 12 });
  });

  it('parseInstallment ignora o que não é parcela: data no fim do nome, parcela impossível, à vista, sem nome', () => {
    expect(parseInstallment('Loja 10/12')).toBeNull();
    expect(parseInstallment('Loja - Parcela 6/5')).toBeNull();
    expect(parseInstallment('Loja - Parcela 0/5')).toBeNull();
    expect(parseInstallment('Loja - Parcela 1/1')).toBeNull();
    expect(parseInstallment('Parcela 1/2')).toBeNull();
    expect(parseInstallment('Loja Exemplo')).toBeNull();
  });

  it('Pix no crédito da fatura vira "Pix no crédito para ..." com nome próprio', () => {
    expect(tidyDescription('Pix no Crédito - FULANO DE TAL')).toBe('Pix no crédito para Fulano de Tal');
    expect(tidyDescription('Pix no Crédito - Loja Exemplo')).toBe('Pix no crédito para Loja Exemplo');
  });

  it('marketplace vem antes do supermercado; multa, encargos e limite convertido em saldo são dívida', () => {
    const valid = new Set(['c_alimentacao', 'c_compras', 'c_dividas']);
    expect(guessCategory('Mercado*Mercadolivre', -99, valid, new Map())).toBe('c_compras');
    expect(guessCategory('Mercado Livre', -99, valid, new Map())).toBe('c_compras');
    expect(guessCategory('Supermercado Exemplo', -30, valid, new Map())).toBe('c_alimentacao');
    expect(guessCategory('Multa por fatura atrasada', -27.5, valid, new Map())).toBe('c_dividas');
    expect(guessCategory('IOF por fatura atrasada', -5, valid, new Map())).toBe('c_dividas');
    expect(guessCategory('Limite convertido em saldo na sua conta do Nubank', -120, valid, new Map())).toBe('c_dividas');
  });

  it('lojas comuns da fatura: lanche, adega, academia por app, jogos e roupa', () => {
    const valid = new Set(['c_alimentacao', 'c_saude', 'c_lazer', 'c_compras']);
    const cat = (d: string) => guessCategory(d, -20, valid, new Map());
    expect(cat('Subway Shopping Exemplo')).toBe('c_alimentacao');
    expect(cat('Adega do Bairro')).toBe('c_alimentacao');
    expect(cat('Wellhub Fulano de Tal')).toBe('c_saude');
    expect(cat('Loja Gamers Club Exemplo')).toBe('c_lazer');
    expect(cat('Lacoste Outlet Exemplo')).toBe('c_compras');
  });
});
