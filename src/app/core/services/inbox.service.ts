import { Injectable, inject, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Transaction } from '../models/models';
import { HIDDEN_MASK, money } from '../utils/format';
import { parseQuickEntry, resolveQuickTarget } from '../utils/quick-entry';
import { guessCategory, learnKey } from '../utils/statement';
import { StoreService } from './store.service';
import { UiService } from './ui.service';

export const INBOX_ENDPOINT = '/api/inbox';

export interface InboxItem {
  id: string;
  text: string;
  at: string;
}

export type InboxStatus = 'ok' | 'not_configured' | 'offline' | 'unavailable';

/**
 * Atalho "Gastei": o atalho do iPhone manda a mensagem para /api/inbox (Vercel);
 * aqui o app busca a fila ao abrir, lança cada gasto e limpa a fila.
 */
@Injectable({ providedIn: 'root' })
export class InboxService {
  private readonly store = inject(StoreService);
  private readonly ui = inject(UiService);
  private running = false;
  readonly lastSync = signal<string | null>(null);
  readonly lastError = signal<string | null>(null);

  /** só funciona no app publicado no Vercel (no app nativo não há o mesmo endereço) */
  readonly supported = !Capacitor.isNativePlatform();

  init(): void {
    if (!this.supported) return;
    void this.pull();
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
      list.push({ ...d, importId: `inbox:${it.id}`, notes: 'Pelo atalho Gastei' });
    }
    return { list, skipped };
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
