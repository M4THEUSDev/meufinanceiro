/**
 * Lançamento rápido por texto (atalho do iPhone / Siri): "55 shawarma", "ontem 32,90 uber xp", "+500 freela".
 * Função pura, usada pelo app ao receber as mensagens do atalho.
 */

export interface QuickEntry {
  type: 'expense' | 'income';
  amount: number;
  description: string;
  /** ISO */
  date: string;
  /** palavras finais que indicam onde lançar: "xp", "pj", "pix", "nubank"… */
  hints: string[];
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** palavras que indicam cartão/conta e saem da descrição */
export const TARGET_WORDS = new Set([
  'nubank', 'nu', 'roxinho', 'xp', 'pf', 'pj', 'itau', 'santander', 'inter', 'c6', 'picpay', 'mercadopago', 'caixa', 'bradesco', 'bb',
  'pix', 'debito', 'dinheiro', 'especie', 'credito', 'cartao', 'conta',
]);
const CONNECTORS = new Set(['no', 'na', 'em', 'com', 'de', 'do', 'da', 'pelo', 'pela', 'via', 'o', 'a']);
const INCOME_WORDS = new Set(['recebi', 'receita', 'entrou', 'ganhei', 'entrada']);
const EXPENSE_WORDS = new Set(['gastei', 'paguei', 'gasto', 'comprei', 'despesa']);
/** unidade falada logo depois do valor ("55 reais") */
const CURRENCY_WORDS = new Set(['reais', 'real', 'conto', 'contos', 'pila', 'pilas']);

/** "55" · "55,9" · "55,90" · "1.200,50" · "1200.50" · "R$55" → número */
export function parseQuickAmount(raw: string): number | null {
  const s = raw.replace(/^r\$/i, '').replace(/reais?$/i, '');
  if (!/^\d{1,3}(\.\d{3})+(,\d{1,2})?$|^\d+(,\d{1,2})?$|^\d+\.\d{1,2}$/.test(s)) return null;
  let v: number;
  if (/,\d{1,2}$/.test(s) || /^\d{1,3}(\.\d{3})+$/.test(s)) v = Number(s.replace(/\./g, '').replace(',', '.'));
  else v = Number(s);
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
}

export function parseQuickEntry(text: string, base: Date = new Date()): QuickEntry | null {
  const tokens = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!tokens.length) return null;
  let type: QuickEntry['type'] = 'expense';
  const date = new Date(base);
  let amount = null as number | null;
  const rest: string[] = [];

  let afterAmount = false;
  for (const [i, tok] of tokens.entries()) {
    const justAfterAmount = afterAmount;
    afterAmount = false;
    let t = tok;
    if (i === 0 && t.startsWith('+')) { type = 'income'; t = t.slice(1); }
    else if (i === 0 && t.startsWith('-')) t = t.slice(1);
    if (!t) continue;
    // sem pontuação final ("shawarma," / "55,00.")
    const w = norm(t).replace(/[!?;:]+$/, '').replace(/(\D)[.,]+$/, '$1');
    if (amount == null && INCOME_WORDS.has(w)) { type = 'income'; continue; }
    if (amount == null && EXPENSE_WORDS.has(w)) continue;
    if (w === 'hoje' || w === 'r$') continue;
    if (justAfterAmount && CURRENCY_WORDS.has(w)) continue;
    if (w === 'ontem') { date.setDate(date.getDate() - 1); continue; }
    if (w === 'anteontem') { date.setDate(date.getDate() - 2); continue; }
    const dm = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(w);
    if (dm) {
      const y = dm[3] ? Number(dm[3].length === 2 ? `20${dm[3]}` : dm[3]) : base.getFullYear();
      const d = new Date(y, Number(dm[2]) - 1, Number(dm[1]), base.getHours(), base.getMinutes());
      // sem ano e no futuro → ano passado
      if (!dm[3] && d.getTime() > base.getTime() + 86400000) d.setFullYear(y - 1);
      date.setTime(d.getTime());
      continue;
    }
    if (amount == null) {
      const v = parseQuickAmount(w.replace(/[.,]$/, ''));
      if (v != null) { amount = v; afterAmount = true; continue; }
    }
    rest.push(t);
  }
  if (amount == null) return null;

  // indicações de cartão/conta no final ("no cartão xp", "pix")
  const hints: string[] = [];
  while (rest.length) {
    const w = norm(rest[rest.length - 1]).replace(/[.,!?]+$/, '');
    if (TARGET_WORDS.has(w)) { hints.unshift(w); rest.pop(); continue; }
    if (CONNECTORS.has(w) && hints.length) { rest.pop(); continue; }
    break;
  }
  while (rest.length && CONNECTORS.has(norm(rest[0]))) rest.shift();
  while (rest.length && CONNECTORS.has(norm(rest[rest.length - 1]))) rest.pop();

  const desc = rest.join(' ').replace(/[.,;:]+$/, '').trim();
  const description = desc ? desc.charAt(0).toUpperCase() + desc.slice(1) : type === 'income' ? 'Receita rápida' : 'Gasto rápido';
  return { type, amount, description, date: date.toISOString(), hints };
}

const GENERIC = new Set(['cartao', 'credito', 'conta', 'debito', 'pix', 'dinheiro', 'especie']);

/**
 * Onde lançar: palavra do cartão/banco no final da mensagem ("xp", "pj", "nubank") ou "pix"/"débito" (conta);
 * sem indicação, usa o destino padrão escolhido na tela do atalho.
 */
export function resolveQuickTarget(
  hints: string[],
  cards: { id: string; name: string; bank: string; accountId: string }[],
  accounts: { id: string; name: string; kind: string; active: boolean }[],
  defaultTarget?: string,
): { accountId: string; cardId?: string } {
  const active = accounts.filter((a) => a.active);
  const words = (s: string) => norm(s).split(/[^a-z0-9]+/).filter(Boolean);
  const [dKind, dId] = (defaultTarget ?? '').split(':');
  const defCard = dKind === 'card' ? cards.find((c) => c.id === dId) : undefined;
  const defAccount = dKind === 'account' ? active.find((a) => a.id === dId) : undefined;
  const fallbackAccount = defAccount?.id ?? defCard?.accountId ?? active[0]?.id ?? accounts[0]?.id ?? '';

  const specific = hints.filter((h) => !GENERIC.has(h)).map((h) => (h === 'nu' || h === 'roxinho' ? 'nubank' : h));
  const wantsAccount = hints.some((h) => h === 'pix' || h === 'debito' || h === 'conta' || h === 'dinheiro' || h === 'especie');
  const wantsCard = hints.some((h) => h === 'cartao' || h === 'credito');

  if (!wantsAccount && specific.length) {
    const scored = cards
      .map((c) => ({ c, n: specific.filter((h) => words(`${c.name} ${c.bank}`).includes(h)).length }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n);
    if (scored.length) {
      const best = scored.filter((x) => x.n === scored[0].n).map((x) => x.c);
      const card = best.find((c) => c.id === defCard?.id) ?? best[0];
      return { accountId: card.accountId, cardId: card.id };
    }
  }
  if (wantsAccount || (specific.length && !wantsCard)) {
    if (hints.includes('dinheiro') || hints.includes('especie')) {
      const cash = active.find((a) => a.kind === 'dinheiro' || a.kind === 'carteira');
      if (cash) return { accountId: cash.id };
    }
    const acc = specific.length ? active.find((a) => specific.some((h) => words(a.name).includes(h))) : undefined;
    if (acc) return { accountId: acc.id };
    if (wantsAccount) return { accountId: fallbackAccount };
  }
  if (wantsCard && !defCard && cards[0]) return { accountId: cards[0].accountId, cardId: cards[0].id };
  if (defCard) return { accountId: defCard.accountId, cardId: defCard.id };
  if (defAccount) return { accountId: defAccount.id };
  if (cards[0]) return { accountId: cards[0].accountId, cardId: cards[0].id };
  return { accountId: fallbackAccount };
}
