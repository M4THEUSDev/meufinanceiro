import { parseQuickAmount, parseQuickEntry, resolveQuickTarget } from './quick-entry';

describe('quick-entry', () => {
  const base = new Date(2026, 11, 2, 13, 30);

  it('lê valores em vários formatos', () => {
    expect(parseQuickAmount('55')).toBe(55);
    expect(parseQuickAmount('55,00')).toBe(55);
    expect(parseQuickAmount('55,9')).toBe(55.9);
    expect(parseQuickAmount('1.200,50')).toBe(1200.5);
    expect(parseQuickAmount('1.200')).toBe(1200);
    expect(parseQuickAmount('32.90')).toBe(32.9);
    expect(parseQuickAmount('R$55')).toBe(55);
    expect(parseQuickAmount('abc')).toBeNull();
  });

  it('"55,00 shawarma" vira despesa de hoje', () => {
    const e = parseQuickEntry('55,00 shawarma', base)!;
    expect(e).toEqual({ type: 'expense', amount: 55, description: 'Shawarma', date: base.toISOString(), hints: [] });
  });

  it('descrição antes do valor, data relativa e cartão no final', () => {
    const e = parseQuickEntry('ontem mercado 120,90 no cartão xp', base)!;
    expect(e.amount).toBe(120.9);
    expect(e.description).toBe('Mercado');
    expect(e.hints).toEqual(['cartao', 'xp']);
    expect(new Date(e.date).getDate()).toBe(1);
  });

  it('receita com + ou "recebi"', () => {
    expect(parseQuickEntry('+500 freela', base)).toEqual(jasmine.objectContaining({ type: 'income', amount: 500, description: 'Freela' }));
    expect(parseQuickEntry('recebi 1.200 do cliente', base)).toEqual(jasmine.objectContaining({ type: 'income', amount: 1200, description: 'Cliente' }));
  });

  it('"gastei 32 uber pix", data dd/mm e sem valor', () => {
    expect(parseQuickEntry('gastei 32 de uber pix', base)).toEqual(jasmine.objectContaining({ amount: 32, description: 'Uber', hints: ['pix'] }));
    const d = new Date(parseQuickEntry('28/11 45 farmácia', base)!.date);
    expect([d.getDate(), d.getMonth()]).toEqual([28, 10]);
    expect(parseQuickEntry('shawarma', base)).toBeNull();
  });

  it('valor falado pela Siri: "55 reais", "R$ 55,00" e frase completa', () => {
    expect(parseQuickEntry('55 reais shawarma', base)).toEqual(jasmine.objectContaining({ amount: 55, description: 'Shawarma' }));
    expect(parseQuickEntry('55 reais de shawarma no débito', base)).toEqual(jasmine.objectContaining({ amount: 55, description: 'Shawarma', hints: ['debito'] }));
    expect(parseQuickEntry('R$ 55,00 shawarma', base)).toEqual(jasmine.objectContaining({ amount: 55, description: 'Shawarma' }));
    expect(parseQuickEntry('55,00 shawarma crédito cartão nubank pf', base)).toEqual(jasmine.objectContaining({ description: 'Shawarma', hints: ['credito', 'cartao', 'nubank', 'pf'] }));
    expect(parseQuickEntry('gastei 20 no real madrid store', base)!.description).toBe('Real madrid store');
  });

  describe('destino', () => {
    const cards = [
      { id: 'k_pf', name: 'Nubank PF', bank: 'Nubank', accountId: 'a_nu' },
      { id: 'k_pj', name: 'Nubank PJ', bank: 'Nubank', accountId: 'a_nu' },
      { id: 'k_xp', name: 'XP', bank: 'XP Investimentos', accountId: 'a_xp' },
    ];
    const accounts = [
      { id: 'a_nu', name: 'Nubank', kind: 'digital', active: true },
      { id: 'a_san', name: 'Santander', kind: 'corrente', active: true },
      { id: 'a_xp', name: 'XP', kind: 'investimento', active: true },
    ];
    const r = (h: string[], d = 'card:k_pf') => resolveQuickTarget(h, cards, accounts, d);

    it('sem indicação usa o padrão', () => {
      expect(r([])).toEqual({ accountId: 'a_nu', cardId: 'k_pf' });
      expect(r([], 'account:a_san')).toEqual({ accountId: 'a_san' });
    });
    it('cartão pelo nome ou banco', () => {
      expect(r(['xp'])).toEqual({ accountId: 'a_xp', cardId: 'k_xp' });
      expect(r(['cartao', 'pj'])).toEqual({ accountId: 'a_nu', cardId: 'k_pj' });
      expect(r(['nubank'], 'card:k_pj')).toEqual({ accountId: 'a_nu', cardId: 'k_pj' });
    });
    it('pix / débito vão para a conta', () => {
      expect(r(['pix'])).toEqual({ accountId: 'a_nu' });
      expect(r(['pix', 'santander'])).toEqual({ accountId: 'a_san' });
      expect(r(['santander'])).toEqual({ accountId: 'a_san' });
    });
  });
});
