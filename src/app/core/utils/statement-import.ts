/**
 * Planejamento da importação de extratos e faturas — funções puras (sem Angular), fáceis de testar.
 *  - buildRows: as linhas do arquivo prontas para conferir (descrição, categoria, parcela, o que vem desmarcado);
 *  - splitOpenInvoice / settleInvoice: quais compras da fatura ainda estão em aberto (o banco informa quanto falta pagar);
 *  - matchManual: lançamentos que você já tinha e que o extrato confirma (em vez de duplicar);
 *  - planImport: o que criar, o que atualizar e as parcelas que ainda virão;
 *  - openInvoiceAfter: quanto ficaria a fatura aberta do cartão depois de importar.
 */
import { Transaction } from '../models/models';
import { round2 } from './format';
import { ParsedStatement, StatementLine, guessCategory, norm, parseInstallment, tidyDescription, transferReason } from './statement';

/** diferença de centavos que o banco arredonda nos pagamentos */
const TOL_CENTS = 5;
/** dias de folga entre a data do seu lançamento e a do extrato */
const MATCH_DAYS = 3;
const DAY = 86400000;

const cents = (v: number) => Math.round(v * 100);
const dayStart = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
const dayGap = (a: string, b: string) => Math.round(Math.abs(dayStart(a) - dayStart(b)) / DAY);

/** a mesma data nos meses seguintes; dia 31 cai no último dia dos meses mais curtos (como no parcelamento do app) */
function shiftMonths(iso: string, n: number): string {
  const b = new Date(iso);
  const lastDay = new Date(b.getFullYear(), b.getMonth() + n + 1, 0).getDate();
  return new Date(b.getFullYear(), b.getMonth() + n, Math.min(b.getDate(), lastDay), b.getHours(), b.getMinutes()).toISOString();
}

/** acrescenta, sem apagar o que você escreveu, de onde veio a confirmação */
function confirmedNote(notes: string | undefined, fileName: string): string {
  const line = `Confirmado no extrato ${fileName}`;
  return notes ? `${notes} · ${line}` : line;
}

// ---------------- Linhas para conferir ----------------

export interface PlanRow extends StatementLine {
  categoryId: string | null;
  selected: boolean;
  /** já importada antes (mesmo importId) */
  duplicate: boolean;
  /** por que provavelmente não é gasto nem ganho; null = lançamento normal */
  reason: string | null;
  /** parcela x de y, lida do texto da linha (cartão) */
  installment?: { index: number; total: number };
}

/** linhas do arquivo prontas para conferir: descrição curta, categoria provável, o que vem desmarcado e a parcela */
export function buildRows(
  p: ParsedStatement,
  ctx: { valid: ReadonlySet<string>; learned: ReadonlyMap<string, string>; userName?: string; isImported: (importId: string) => boolean },
): PlanRow[] {
  const byId = new Map(p.lines.map((x) => [x.importId, x] as const));
  return p.lines.map((l) => {
    const duplicate = ctx.isImported(l.importId);
    const reason = transferReason(l, { userName: ctx.userName, byId }) ?? (p.isCard && l.amount > 0 ? 'pagamento ou estorno' : null);
    const fallback = l.amount < 0 ? (ctx.valid.has('c_outros_d') ? 'c_outros_d' : null) : ctx.valid.has('c_outros_r') ? 'c_outros_r' : null;
    // "Loja - Parcela 3/5" na fatura do cartão: o nome fica limpo e a parcela vai à parte
    const parcela = p.isCard ? parseInstallment(l.description) : null;
    const description = tidyDescription(parcela?.name ?? l.description, ctx.userName);
    return {
      ...l,
      description,
      // a categoria sai do nome já limpo: números de CPF, CNPJ, agência e conta não entram na busca
      categoryId: guessCategory(description, l.amount, ctx.valid, ctx.learned) ?? fallback,
      duplicate,
      reason,
      selected: !duplicate && !reason,
      installment: parcela ? { index: parcela.index, total: parcela.total } : undefined,
    };
  });
}

// ---------------- Fatura: o que já foi pago ----------------

export interface Settled {
  /** compras da fatura que o banco já recebeu o pagamento (importId) */
  ids: Set<string>;
  /** soma dessas compras */
  total: number;
  /** quanto da fatura aberta no banco as compras do arquivo não explicam (positivo: falta; negativo: sobra) */
  leftover: number;
}

/** a fatura aberta no banco diz quanto falta pagar: as compras mais antigas, além disso, já foram pagas */
export function settleInvoice(rows: readonly PlanRow[], bankOpen: number): Settled {
  const purchases = rows.filter((r) => r.amount < 0 && !r.reason);
  const { open, leftover } = splitOpenInvoice(purchases, bankOpen);
  const paid = purchases.filter((r) => !open.has(r.importId));
  return { ids: new Set(paid.map((r) => r.importId)), total: round2(paid.reduce((s, r) => s - r.amount, 0)), leftover };
}

export interface OpenSplit {
  /** compras que continuam em aberto no banco (importId) */
  open: Set<string>;
  /** quanto do valor em aberto no banco as compras do arquivo não explicam (positivo: falta; negativo: sobra) */
  leftover: number;
}

/**
 * O banco paga a fatura da compra mais antiga para a mais nova, então o que está em aberto são as compras mais
 * recentes, até somar o valor da fatura aberta. No dia da divisa o extrato não diz a hora de cada compra: usa as
 * compras do dia que melhor somam o que falta.
 */
export function splitOpenInvoice(purchases: readonly StatementLine[], openAmount: number): OpenSplit {
  const open = new Set<string>();
  let remaining = cents(openAmount);
  if (remaining <= TOL_CENTS) return { open, leftover: 0 };
  const byDay = new Map<number, StatementLine[]>();
  for (const l of purchases) {
    const k = dayStart(l.date);
    const day = byDay.get(k);
    if (day) day.push(l);
    else byDay.set(k, [l]);
  }
  for (const k of [...byDay.keys()].sort((a, b) => b - a)) {
    if (remaining <= TOL_CENTS) break;
    const day = byDay.get(k)!;
    const total = day.reduce((s, l) => s + cents(-l.amount), 0);
    if (total <= remaining + TOL_CENTS) {
      for (const l of day) open.add(l.importId);
      remaining -= total;
      continue;
    }
    for (const l of closestSubset(day, remaining)) {
      open.add(l.importId);
      remaining -= cents(-l.amount);
    }
    break;
  }
  return { open, leftover: Math.abs(remaining) <= TOL_CENTS ? 0 : round2(remaining / 100) };
}

/** as compras do dia cuja soma fica mais perto do valor (pode ser nenhuma) */
function closestSubset(day: readonly StatementLine[], target: number): StatementLine[] {
  const amounts = day.map((l) => cents(-l.amount));
  if (day.length > 16) {
    // dia com lançamentos demais para testar todas as combinações: segue a ordem do arquivo
    const out: StatementLine[] = [];
    let sum = 0;
    day.forEach((l, i) => {
      if (sum + amounts[i] <= target + TOL_CENTS) {
        out.push(l);
        sum += amounts[i];
      }
    });
    return out;
  }
  let best = 0;
  let bestGap = Math.abs(target);
  for (let mask = 1; mask < 1 << day.length; mask++) {
    let sum = 0;
    for (let i = 0; i < day.length; i++) if (mask & (1 << i)) sum += amounts[i];
    const gap = Math.abs(sum - target);
    if (gap < bestGap) {
      best = mask;
      bestGap = gap;
    }
  }
  return day.filter((_, i) => best & (1 << i));
}

// ---------------- Lançamentos que você já tinha ----------------

export interface MatchScope {
  cardId?: string;
  accountId: string;
}

/**
 * Para cada linha do extrato, o lançamento seu (sem importId) que ela confirma: mesmo tipo, mesmo valor e até
 * 3 dias de diferença, no mesmo cartão ou na mesma conta; parcela com o mesmo número. Um lançamento só vale para
 * uma linha (o de data mais próxima).
 */
export function matchManual(rows: readonly PlanRow[], existing: readonly Transaction[], scope: MatchScope): Map<string, Transaction> {
  const pool = existing.filter((t) => !t.importId && (scope.cardId ? t.cardId === scope.cardId : !t.cardId && t.accountId === scope.accountId));
  const pairs: { row: number; tx: Transaction; gap: number }[] = [];
  rows.forEach((r, row) => {
    if (r.duplicate || r.reason) return;
    const type = r.amount < 0 ? 'expense' : 'income';
    for (const tx of pool) {
      if (tx.type !== type || Math.abs(tx.amount - Math.abs(r.amount)) > 0.005) continue;
      if (r.installment && tx.installment && (tx.installment.index !== r.installment.index || tx.installment.total !== r.installment.total)) continue;
      const gap = dayGap(tx.date, r.date);
      if (gap <= MATCH_DAYS) pairs.push({ row, tx, gap });
    }
  });
  pairs.sort((a, b) => a.gap - b.gap || a.row - b.row);
  const out = new Map<string, Transaction>();
  const used = new Set<string>();
  for (const p of pairs) {
    const id = rows[p.row].importId;
    if (out.has(id) || used.has(p.tx.id)) continue;
    out.set(id, p.tx);
    used.add(p.tx.id);
  }
  return out;
}

// ---------------- Plano de importação ----------------

export interface PlanInput {
  rows: readonly PlanRow[];
  fileName: string;
  /** conta que recebe os lançamentos (a que paga o cartão, se for fatura) */
  accountId: string;
  card?: { id: string };
  existing: readonly Transaction[];
  /** compras da fatura (importId) que o banco já recebeu o pagamento */
  settled?: ReadonlySet<string>;
  /** gera ids de grupos de parcelas */
  newId: (prefix: string) => string;
}

/** o que acontece com cada linha do arquivo (para mostrar na conferência) */
export interface RowInfo {
  /** create: vira lançamento · link: confirma um lançamento seu · update: já importada, só passa a constar paga · skip: nada */
  action: 'create' | 'link' | 'update' | 'skip';
  /** lançamento seu que a linha confirma */
  match?: Transaction;
  /** compra que o banco já recebeu o pagamento */
  paid: boolean;
  /** parcelas futuras criadas a partir desta linha */
  ahead: number;
}

export interface ImportPlan {
  /** lançamentos novos: as linhas do extrato e as parcelas que ainda virão */
  create: Omit<Transaction, 'id' | 'createdAt'>[];
  /** lançamentos seus que o extrato confirma ou atualiza */
  patch: { id: string; set: Partial<Transaction> }[];
  /** linha do extrato (importId) → lançamento seu que ela confirma */
  matches: Map<string, Transaction>;
  /** linha do extrato (importId) → o que vai acontecer com ela */
  info: Map<string, RowInfo>;
  stats: {
    /** linhas do extrato que viram lançamento novo */
    created: number;
    /** linhas que confirmam lançamentos seus */
    linked: number;
    /** parcelas futuras criadas */
    ahead: number;
    /** compras que passam a constar como pagas (novas, vinculadas ou já importadas) */
    settled: number;
    /** soma dessas compras: é o que sai do saldo da conta que paga o cartão */
    settledAmount: number;
    /** soma das parcelas futuras criadas */
    aheadAmount: number;
  };
}

export function planImport(i: PlanInput): ImportPlan {
  const card = i.card;
  const byImport = new Map<string, Transaction>();
  const taken = new Set<string>(); // "grupo#parcela" que já existe
  for (const t of i.existing) {
    if (t.importId) byImport.set(t.importId, t);
    if (t.installment) taken.add(`${t.installment.group}#${t.installment.index}`);
  }
  const matches = matchManual(i.rows, i.existing, { cardId: card?.id, accountId: i.accountId });
  const info = new Map<string, RowInfo>();
  const create: ImportPlan['create'] = [];
  const patch: ImportPlan['patch'] = [];
  const groups = new Map<string, string>();
  let linked = 0;
  let ahead = 0;
  let aheadCents = 0;
  let settled = 0;
  let settledCents = 0;
  const markSettled = (amount: number) => {
    settled++;
    settledCents += cents(amount);
  };

  // a parcela continua a compra parcelada que você já tem no cartão (mesmo nome e total); senão, abre uma nova
  const groupFor = (r: PlanRow, m?: Transaction): string => {
    if (m?.installment) return m.installment.group;
    const total = r.installment!.total;
    const key = `${norm(r.description)}|${total}`;
    let g = groups.get(key);
    if (!g) {
      const same = i.existing.find((t) => t.installment && t.cardId === card!.id && t.installment.total === total && norm(t.description) === norm(r.description));
      g = same?.installment?.group ?? i.newId('ig');
      groups.set(key, g);
    }
    return g;
  };

  for (const r of i.rows) {
    const onCard = !!card && r.amount < 0;
    const paidNow = onCard && !!i.settled?.has(r.importId);
    if (r.duplicate) {
      // já importada antes: só atualiza o que o banco agora informa como pago
      const t = byImport.get(r.importId);
      const update = paidNow && !!t && t.cardId === card!.id && !t.invoicePaid;
      if (update) {
        patch.push({ id: t!.id, set: { invoicePaid: true } });
        markSettled(t!.amount);
      }
      info.set(r.importId, { action: update ? 'update' : 'skip', paid: paidNow, ahead: 0 });
      continue;
    }
    if (!r.selected) {
      info.set(r.importId, { action: 'skip', paid: paidNow, ahead: 0 });
      continue;
    }
    const m = matches.get(r.importId);
    const plan = onCard && r.installment ? { group: groupFor(r, m), index: r.installment.index, total: r.installment.total } : undefined;
    const before = ahead;
    if (m) {
      // o banco é a fonte da data e do pagamento; o resto fica como você lançou
      const set: Partial<Transaction> = { importId: r.importId, paid: true, notes: confirmedNote(m.notes, i.fileName) };
      if (dayGap(m.date, r.date) > 0) set.date = r.date;
      if (paidNow && !m.invoicePaid) {
        set.invoicePaid = true;
        markSettled(m.amount);
      }
      if (plan && !m.installment) set.installment = plan;
      patch.push({ id: m.id, set });
      linked++;
    } else {
      create.push({
        type: r.amount < 0 ? 'expense' : 'income',
        description: r.description,
        amount: Math.abs(r.amount),
        categoryId: r.categoryId ?? (r.amount < 0 ? 'c_outros_d' : 'c_outros_r'),
        accountId: i.accountId,
        cardId: onCard ? card!.id : undefined,
        invoicePaid: paidNow || undefined,
        date: r.date,
        paid: true,
        importId: r.importId,
        notes: `Importado de ${i.fileName}`,
        installment: plan,
      });
      if (paidNow) markSettled(Math.abs(r.amount));
    }
    const row: RowInfo = { action: m ? 'link' : 'create', match: m, paid: paidNow, ahead: 0 };
    info.set(r.importId, row);
    if (!plan) continue;
    // as parcelas seguintes da mesma compra já entram na fatura dos próximos meses (e no limite usado)
    taken.add(`${plan.group}#${plan.index}`);
    for (let k = plan.index + 1; k <= plan.total; k++) {
      if (taken.has(`${plan.group}#${k}`)) continue;
      taken.add(`${plan.group}#${k}`);
      create.push({
        type: 'expense',
        description: m?.description ?? r.description,
        amount: Math.abs(r.amount),
        categoryId: m?.categoryId ?? r.categoryId ?? 'c_outros_d',
        accountId: i.accountId,
        cardId: card!.id,
        date: shiftMonths(r.date, k - plan.index),
        paid: true,
        notes: `Parcela prevista a partir de ${i.fileName}`,
        installment: { group: plan.group, index: k, total: plan.total },
      });
      ahead++;
      aheadCents += cents(-r.amount);
    }
    row.ahead = ahead - before;
  }
  return {
    create,
    patch,
    matches,
    info,
    stats: { created: create.length - ahead, linked, ahead, settled, settledAmount: round2(settledCents / 100), aheadAmount: round2(aheadCents / 100) },
  };
}

/** fatura aberta do cartão depois de aplicar o plano (mesma regra do app: não quitadas, antes do fechamento) */
export function openInvoiceAfter(existing: readonly Transaction[], plan: ImportPlan, cardId: string, cutoff: number): number {
  const patches = new Map(plan.patch.map((p) => [p.id, p.set]));
  let sum = 0;
  const count = (t: Pick<Transaction, 'cardId' | 'invoicePaid' | 'date' | 'amount'>) => {
    if (t.cardId === cardId && !t.invoicePaid && new Date(t.date).getTime() < cutoff) sum += t.amount;
  };
  for (const t of existing) count(patches.has(t.id) ? { ...t, ...patches.get(t.id) } : t);
  for (const t of plan.create) count(t);
  return round2(sum);
}
