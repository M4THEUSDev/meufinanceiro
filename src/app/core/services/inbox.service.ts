import { Injectable, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Transaction } from '../models/models';
import { HIDDEN_MASK, money } from '../utils/format';
import { parseQuickEntry, resolveQuickTarget } from '../utils/quick-entry';
import { INCOME_RULES, RULES, guessCategory, learnKey } from '../utils/statement';
import { StoreService } from './store.service';
import { UiService } from './ui.service';

export const INBOX_ENDPOINT = '/api/inbox';

export interface InboxItem {
  id: string;
  text: string;
  at: string;
  /** escolhidos à mão na tela do botão de ação */
  categoria?: string;
  alvo?: string;
}

/**
 * O que a tela do botão de ação (gastei.html) precisa para sugerir categoria e cartão.
 * Sem saldos nem valores: só nomes de categorias, contas e cartões e as descrições já usadas.
 */
export interface QuickProfile {
  v: 1;
  at: string;
  cats: { id: string; name: string; type: 'expense' | 'income'; color: string }[];
  targets: { id: string; name: string; kind: 'card' | 'account' }[];
  def: string;
  learned: Record<string, string>;
  rules: { e: [string, string][]; i: [string, string][] };
  sugg: { t: 'e' | 'i'; d: string }[];
}

const PROFILE_SENT = 'mf:perfil:enviado';

export type InboxStatus = 'ok' | 'not_configured' | 'offline' | 'unavailable';

/**
 * Atalho "Gastei": o atalho do iPhone manda a mensagem para /api/inbox (Vercel);
 * aqui o app busca a fila ao abrir, lança cada gasto e limpa a fila.
 */
@Injectable({ providedIn: 'root' })
export class InboxService {
  private readonly store = inject(StoreService);
  private readonly ui = inject(UiService);
  private readonly injector = inject(Injector);
  private running = false;
  readonly lastSync = signal<string | null>(null);
  readonly lastError = signal<string | null>(null);

  /** só funciona no app publicado no Vercel (no app nativo não há o mesmo endereço) */
  readonly supported = !Capacitor.isNativePlatform();

  init(): void {
    if (!this.supported) return;
    // busca ao abrir e de novo logo depois de entrar (sessão expirada) ou de gerar a chave
    const canPull = computed(() => !!(this.store.settings().loggedIn && this.store.settings().quickToken));
    effect(() => {
      if (canPull()) untracked(() => void this.pull());
    }, { injector: this.injector });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void this.pull();
    });
    window.addEventListener('online', () => void this.pull());
  }

  token(): string | undefined {
    return this.store.settings().quickToken;
  }

  /** gera a chave na primeira vez (24 bytes aleatórios em base64url) */
  ensureToken(): string {
    return this.token() ?? this.regenerate();
  }

  regenerate(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    this.store.updateSettings({ quickToken: token });
    return token;
  }

  shortcutUrl(): string {
    return `${location.origin}${INBOX_ENDPOINT}?k=${this.ensureToken()}`;
  }

  async status(): Promise<InboxStatus> {
    if (!navigator.onLine) return 'offline';
    try {
      const r = await fetch(`${INBOX_ENDPOINT}?ping=1`, { cache: 'no-store' });
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return 'unavailable';
      return ((await r.json()) as { configured?: boolean }).configured ? 'ok' : 'not_configured';
    } catch {
      return 'unavailable';
    }
  }

  /** envia uma mensagem de teste (não entra na fila) e devolve a resposta que o atalho mostraria */
  async test(): Promise<string> {
    try {
      const r = await fetch(`${INBOX_ENDPOINT}?k=${this.ensureToken()}&test=1`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto: 'teste' }),
      });
      const t = await r.text();
      return (r.headers.get('content-type') ?? '').includes('text/plain') ? t : 'O recebedor não respondeu. Ele só existe no app publicado no Vercel.';
    } catch {
      return 'Sem conexão com o recebedor.';
    }
  }

  /** transforma as mensagens em lançamentos (pura, sem rede) */
  /** entende "55 shawarma nubank" e monta o lançamento (categoria aprendida, cartão/conta, data) */
  draft(text: string, at: Date = new Date()): Omit<Transaction, 'id' | 'createdAt'> | null {
    const e = parseQuickEntry(text, at);
    if (!e) return null;
    const s = this.store.settings();
    const cats = this.store.categories();
    const valid = new Set(cats.map((c) => c.id));
    const learned = new Map<string, string>();
    for (const t of [...this.store.transactions()].reverse()) learned.set(`${t.type === 'expense' ? 'e' : 'i'}:${learnKey(t.description)}`, t.categoryId);
    const fallback = cats.find((c) => c.id === (e.type === 'expense' ? 'c_outros_d' : 'c_outros_r'))?.id ?? cats.find((c) => c.type === e.type)?.id ?? '';
    const target = resolveQuickTarget(e.hints, this.store.cards(), this.store.accounts(), s.quickTarget);
    return {
      type: e.type,
      description: e.description,
      amount: e.amount,
      categoryId: guessCategory(e.description, e.type === 'expense' ? -e.amount : e.amount, valid, learned) ?? fallback,
      accountId: target.accountId,
      cardId: e.type === 'expense' ? target.cardId : undefined,
      date: e.date,
      paid: true,
    };
  }

  toTransactions(items: InboxItem[]): { list: Omit<Transaction, 'id' | 'createdAt'>[]; skipped: InboxItem[] } {
    const list: Omit<Transaction, 'id' | 'createdAt'>[] = [];
    const skipped: InboxItem[] = [];
    for (const it of items) {
      const d = this.draft(it.text, new Date(it.at));
      if (!d) { skipped.push(it); continue; }
      // escolhas feitas na tela do botão de ação valem se ainda existirem no app
      const cat = it.categoria ? this.store.categories().find((c) => c.id === it.categoria && c.type === d.type) : undefined;
      if (cat) d.categoryId = cat.id;
      const [kind, id] = (it.alvo ?? '').split(':');
      const card = kind === 'card' ? this.store.card(id) : undefined;
      const account = kind === 'account' ? this.store.account(id) : undefined;
      if (card) {
        d.accountId = card.accountId;
        d.cardId = d.type === 'expense' ? card.id : undefined;
      } else if (account) {
        d.accountId = account.id;
        d.cardId = undefined;
      }
      list.push({ ...d, importId: `inbox:${it.id}`, notes: 'Pelo atalho Gastei' });
    }
    return { list, skipped };
  }

  /** conta ou cartão usado quando a mensagem não diz qual */
  defaultTarget(): string {
    const t = this.store.settings().quickTarget;
    const [kind, id] = (t ?? '').split(':');
    if ((kind === 'card' && this.store.card(id)) || (kind === 'account' && this.store.account(id))) return t!;
    const c = this.store.cards()[0];
    if (c) return `card:${c.id}`;
    const a = this.store.activeAccounts()[0] ?? this.store.accounts()[0];
    return a ? `account:${a.id}` : '';
  }

  /** monta o perfil para a tela do botão de ação (pura, sem rede) */
  profile(now: Date = new Date()): QuickProfile {
    const cats = this.store.categories().filter((c) => !c.archived);
    const valid = new Set(cats.map((c) => c.id));
    const txs = [...this.store.transactions()].sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
    const learned: Record<string, string> = {};
    let n = 0;
    for (const t of txs) {
      if (n >= 500) break;
      const k = `${t.type === 'expense' ? 'e' : 'i'}:${learnKey(t.description)}`;
      if (k.length > 2 && !(k in learned) && valid.has(t.categoryId)) { learned[k] = t.categoryId; n++; }
    }
    const since = new Date(now.getTime() - 90 * 86400000).toISOString().slice(0, 10);
    const freq = new Map<string, { t: 'e' | 'i'; d: string; n: number }>();
    for (const t of txs) {
      if (t.date < since || t.date > now.toISOString().slice(0, 10)) continue;
      const d = t.description.trim();
      if (!d || d.length > 40) continue;
      const key = `${t.type}:${d.toLowerCase()}`;
      const f = freq.get(key) ?? { t: t.type === 'expense' ? 'e' : 'i', d, n: 0 };
      f.n++;
      freq.set(key, f);
    }
    const sugg = [...freq.values()].sort((a, b) => b.n - a.n).slice(0, 16).map(({ t, d }) => ({ t, d }));
    const rules = (list: [RegExp, string][]) => list.filter(([, id]) => valid.has(id)).map(([re, id]) => [re.source, id] as [string, string]);
    return {
      v: 1,
      at: now.toISOString(),
      cats: cats.map((c) => ({ id: c.id, name: c.name, type: c.type, color: c.color })),
      targets: [
        ...this.store.cards().map((c) => ({ id: `card:${c.id}`, name: c.name, kind: 'card' as const })),
        ...this.store.activeAccounts().map((a) => ({ id: `account:${a.id}`, name: a.name, kind: 'account' as const })),
      ],
      def: this.defaultTarget(),
      learned,
      rules: { e: rules(RULES), i: rules(INCOME_RULES) },
      sugg,
    };
  }

  /** manda o perfil quando mudou (ou a cada 7 dias, para não expirar no servidor) */
  async syncProfile(token: string): Promise<void> {
    const p = this.profile();
    const body = JSON.stringify(p);
    const sig = `${token.slice(-6)}:${body.length}:${hash(body.replace(/"at":"[^"]*",/, ''))}`;
    let last: { sig: string; at: number } | null = null;
    try { last = JSON.parse(localStorage.getItem(PROFILE_SENT) ?? 'null'); } catch { last = null; }
    if (last?.sig === sig && Date.now() - last.at < 7 * 86400000) return;
    const r = await fetch(`${INBOX_ENDPOINT}?perfil=1`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body,
    });
    if (r.ok) {
      try { localStorage.setItem(PROFILE_SENT, JSON.stringify({ sig, at: Date.now() })); } catch { /* sem espaço */ }
    }
  }

  /** busca a fila, lança e limpa; devolve quantos lançamentos entraram */
  async pull(opts: { silent?: boolean } = {}): Promise<number> {
    const token = this.token();
    if (!this.supported || !token || this.running || !navigator.onLine || !this.store.settings().loggedIn) return 0;
    this.running = true;
    try {
      const r = await fetch(INBOX_ENDPOINT, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) {
        this.lastError.set(r.status === 503 ? 'not_configured' : 'unavailable');
        return 0;
      }
      const { items } = (await r.json()) as { items: InboxItem[] };
      this.lastError.set(null);
      this.lastSync.set(new Date().toISOString());
      void this.syncProfile(token).catch(() => undefined);
      if (!items?.length) return 0;
      const fresh = items.filter((i) => !this.store.hasImportId(`inbox:${i.id}`));
      const { list, skipped } = this.toTransactions(fresh);
      const added = this.store.importTransactions(list);
      // limpa tudo o que já está no app (inclusive o que não foi entendido, para não travar a fila)
      await fetch(INBOX_ENDPOINT, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: items.map((i) => i.id) }),
      }).catch(() => undefined);
      if (!opts.silent && (added || skipped.length)) {
        const first = list[0];
        const v = first ? (this.store.hidden() ? HIDDEN_MASK : money(first.amount)) : '';
        await this.ui.toast({
          title: added === 1 ? 'Lançado pelo atalho' : `${added} lançamentos do atalho`,
          message: skipped.length
            ? `Não entendi: "${skipped.map((x) => x.text).join('", "')}"`
            : added === 1 ? `${first.description} · ${v}` : `Último: ${list[list.length - 1].description}`,
          tone: skipped.length ? 'warning' : 'success',
        });
      }
      return added;
    } catch {
      this.lastError.set('unavailable');
      return 0;
    } finally {
      this.running = false;
    }
  }
}

/** resumo curto (não criptográfico) só para saber se o perfil mudou */
function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
