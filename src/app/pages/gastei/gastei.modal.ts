import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { IonContent, IonIcon, ModalController } from '@ionic/angular/standalone';
import { Transaction } from '../../core/models/models';
import { InboxService } from '../../core/services/inbox.service';
import { StoreService } from '../../core/services/store.service';
import { UiService } from '../../core/services/ui.service';
import { HIDDEN_MASK, money, startOfDay } from '../../core/utils/format';
import { CategoryIconComponent } from '../../shared/components/category-icon.component';
import { openPicker } from '../../shared/components/picker.modal';
import { MoneyPipe } from '../../shared/pipes/money.pipe';
import { openTransactionForm } from '../transactions/transaction-form.modal';

type Draft = Omit<Transaction, 'id' | 'createdAt'>;

/** Gastei — lançamento rápido por texto: "55 shawarma nubank" */
@Component({
  selector: 'mf-gastei',
  imports: [IonContent, IonIcon, CategoryIconComponent, MoneyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-content class="mf-page">
      <div class="wrap">
        <div class="head">
          <h1>Gastei</h1>
          <button class="mf-reset close" type="button" aria-label="Fechar" (click)="close()"><ion-icon name="close"></ion-icon></button>
        </div>

        <form class="entry" [class.ok]="draft()" (submit)="$event.preventDefault(); save()">
          <input #box id="gastei-texto" type="text" inputmode="text" autocomplete="off" autocapitalize="off" enterkeyhint="send"
            placeholder="ex.: 55 shawarma nubank" aria-label="O que você gastou" [value]="text()" (input)="onInput($any($event.target).value)">
          @if (text()) { <button class="mf-reset clear" type="button" aria-label="Limpar" (click)="clear()"><ion-icon name="close-circle"></ion-icon></button> }
        </form>
        <p class="hint">Escreva como falaria. Use <b>+</b> ou "recebi" para receita, "ontem" ou 05/12 para a data.</p>

        @if (draft(); as d) {
          <div class="preview">
            <div class="top">
              <div class="grow">
                <span class="cap">Vai lançar</span>
                <span class="amount num" [class.inc]="d.type === 'income'">{{ d.type === 'income' ? '+' : '−' }} {{ d.amount | money }}</span>
                <span class="desc">{{ d.description }}</span>
              </div>
              @if (category(); as c) { <mf-category-icon [icon]="c.icon" [color]="c.color" [size]="46"></mf-category-icon> }
            </div>
            <div class="chips">
              <button class="mf-reset chip" type="button" [style.--c]="catColor()" (click)="pickCategory()">{{ category()?.name ?? 'Categoria' }}<ion-icon name="chevron-down"></ion-icon></button>
              <button class="mf-reset chip" type="button" (click)="pickTarget()">{{ targetLabel() }}<ion-icon name="chevron-down"></ion-icon></button>
              <button class="mf-reset chip" type="button" (click)="pickDate()">{{ dateLabel() }}<ion-icon name="chevron-down"></ion-icon></button>
            </div>
          </div>
        } @else if (text().trim()) {
          <div class="preview empty"><ion-icon name="help-circle-outline"></ion-icon><span>Coloque o valor, por exemplo <b>55 shawarma</b>.</span></div>
        }

        <button class="mf-reset go" type="button" [disabled]="!draft()" (click)="save()">
          {{ draft()?.type === 'income' ? 'Lançar receita' : 'Lançar gasto' }}
        </button>

        @if (repeat().length) {
          <div class="block">
            <span class="cap">Toque para repetir</span>
            <div class="chips">
              @for (r of repeat(); track r) { <button class="mf-reset chip plain" type="button" (click)="use(r)">{{ r }}</button> }
            </div>
          </div>
        }

        @if (today().length) {
          <div class="block">
            <span class="cap">Lançados hoje</span>
            <div class="mf-list">
              @for (t of today(); track t.id) {
                <div class="row">
                  <i class="dot" [style.background]="dotColor(t)"></i>
                  <span class="grow ellipsis">{{ t.description }}</span>
                  <span class="via">{{ t.importId?.startsWith('inbox:') ? 'pelo atalho' : 'no app' }}</span>
                  <span class="num val" [class.inc]="t.type === 'income'">{{ t.type === 'income' ? '+' : '−' }} {{ t.amount | money }}</span>
                </div>
              }
            </div>
          </div>
        }

        <button class="mf-reset full" type="button" (click)="fullForm()"><ion-icon name="create-outline"></ion-icon>Abrir formulário completo (parcelas, observações…)</button>
      </div>
    </ion-content>
  `,
  styles: `
    .wrap { display: flex; flex-direction: column; gap: 14px; padding: 18px 18px calc(32px + env(safe-area-inset-bottom)); }
    .head { display: flex; align-items: center; justify-content: space-between; }
    h1 { margin: 0; font-size: 24px; font-weight: 700; letter-spacing: -0.5px; }
    .close { width: 36px; height: 36px; border-radius: 18px; background: var(--ion-color-step-50); display: grid; place-items: center; font-size: 18px; color: var(--mf-text-secondary); }
    .entry { display: flex; align-items: center; height: 60px; padding: 0 12px 0 16px; border-radius: 18px; background: var(--ion-background-color);
      border: 1.5px solid var(--mf-border-strong); transition: border-color 150ms; }
    .entry.ok { border-color: var(--ion-color-primary); }
    .entry input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--ion-text-color); font: 500 19px/1 var(--ion-font-family); }
    .entry input::placeholder { color: var(--mf-text-tertiary); font-weight: 400; }
    .clear { font-size: 22px; color: var(--mf-text-tertiary); display: grid; }
    .hint { margin: -6px 2px 0; font-size: 12px; line-height: 16px; color: var(--mf-text-secondary); }
    .hint b { color: var(--ion-text-color); }
    .preview { border-radius: 20px; padding: 16px; background: var(--ion-card-background); border: var(--mf-card-border); box-shadow: var(--mf-elevation-sm); }
    .preview.empty { display: flex; align-items: center; gap: 10px; color: var(--mf-text-secondary); font-size: 14px; }
    .preview.empty ion-icon { font-size: 22px; flex: 0 0 auto; }
    .top { display: flex; gap: 12px; align-items: flex-start; }
    .grow { flex: 1; min-width: 0; }
    .cap { display: block; font-size: 12px; color: var(--mf-text-secondary); }
    .amount { display: block; font-size: 34px; line-height: 40px; font-weight: 700; color: var(--ion-color-danger); }
    .amount.inc, .val.inc { color: var(--ion-color-success); }
    .desc { display: block; font-size: 16px; font-weight: 600; margin-top: 2px; }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
    .block .chips { margin-top: 8px; }
    .chip { --c: var(--mf-text-secondary); display: inline-flex; align-items: center; gap: 4px; height: 34px; padding: 0 12px; border-radius: 17px;
      font-size: 13px; font-weight: 500; color: var(--ion-text-color); background: color-mix(in srgb, var(--c) 16%, var(--ion-card-background));
      border: 1px solid color-mix(in srgb, var(--c) 35%, transparent); }
    .chip ion-icon { font-size: 13px; color: var(--mf-text-secondary); }
    .chip.plain { height: 36px; padding: 0 14px; background: var(--ion-card-background); border: 1px solid var(--mf-border-strong); }
    .go { height: 54px; border-radius: 27px; text-align: center; background: var(--ion-color-primary); color: var(--ion-color-primary-contrast); font-size: 16px; font-weight: 700;
      box-shadow: var(--mf-elevation-brand); transition: opacity 150ms, transform 120ms; }
    .go:active { transform: scale(0.98); }
    .go:disabled { opacity: 0.35; box-shadow: none; }
    .block { display: flex; flex-direction: column; }
    .block .mf-list { margin-top: 8px; }
    .row { display: flex; align-items: center; gap: 10px; padding: 11px 14px; font-size: 14px; }
    .dot { width: 8px; height: 8px; border-radius: 4px; flex: 0 0 auto; }
    .via { font-size: 12px; color: var(--mf-text-tertiary); }
    .val { min-width: 76px; text-align: right; }
    .full { display: flex; align-items: center; justify-content: center; gap: 8px; height: 44px; font-size: 14px; color: var(--mf-text-secondary); }
    .full ion-icon { font-size: 18px; }
  `,
})
export class GasteiModal implements AfterViewInit {
  private readonly modal = inject(ModalController);
  private readonly store = inject(StoreService);
  private readonly inbox = inject(InboxService);
  private readonly ui = inject(UiService);
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');

  readonly text = signal('');
  /** escolhas feitas nos chips (valem até o texto ser apagado) */
  private readonly catOverride = signal<string | null>(null);
  private readonly targetOverride = signal<{ accountId: string; cardId?: string } | null>(null);
  private readonly dateOverride = signal<string | null>(null);

  private readonly parsed = computed(() => this.inbox.draft(this.text()));
  readonly draft = computed<Draft | null>(() => {
    const d = this.parsed();
    if (!d) return null;
    const cat = this.catOverride();
    const tgt = this.targetOverride();
    const out: Draft = { ...d };
    if (cat && this.store.category(cat)?.type === d.type) out.categoryId = cat;
    if (tgt) { out.accountId = tgt.accountId; out.cardId = d.type === 'expense' ? tgt.cardId : undefined; }
    const date = this.dateOverride();
    if (date) out.date = date;
    return out;
  });
  readonly category = computed(() => this.store.category(this.draft()?.categoryId));
  readonly catColor = computed(() => {
    const c = this.category()?.color;
    return c ? `var(--mf-category-${c})` : 'var(--mf-text-secondary)';
  });
  readonly targetLabel = computed(() => {
    const d = this.draft();
    if (!d) return '';
    if (d.cardId) return this.store.card(d.cardId)?.name ?? 'Cartão';
    return this.store.account(d.accountId)?.name ?? 'Conta';
  });
  readonly dateLabel = computed(() => {
    const d = this.draft();
    if (!d) return '';
    const day = startOfDay(new Date(d.date)).getTime();
    const today = startOfDay(new Date()).getTime();
    const diff = Math.round((today - day) / 86_400_000);
    if (diff === 0) return 'Hoje';
    if (diff === 1) return 'Ontem';
    const dt = new Date(d.date);
    return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}`;
  });

  /** gastos mais repetidos nos últimos 60 dias, no formato que se digita */
  readonly repeat = computed(() => {
    const since = Date.now() - 60 * 86_400_000;
    const count = new Map<string, { n: number; text: string }>();
    for (const t of this.store.transactions()) {
      if (t.type !== 'expense' || t.installment || new Date(t.date).getTime() < since) continue;
      const key = t.description.toLowerCase();
      const amount = Number.isInteger(t.amount) ? String(t.amount) : t.amount.toFixed(2).replace('.', ',');
      const cur = count.get(key);
      if (cur) cur.n++;
      else count.set(key, { n: 1, text: `${t.description.toLowerCase()} ${amount}` });
    }
    return [...count.values()].filter((x) => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, 4).map((x) => x.text);
  });
  readonly today = computed(() => {
    const start = startOfDay(new Date()).getTime();
    return this.store.transactions().filter((t) => new Date(t.date).getTime() >= start && new Date(t.date).getTime() <= Date.now() + 60_000).slice(0, 4);
  });

  ngAfterViewInit(): void {
    // depois da animação do sheet; no iPhone o teclado só sobe se o toque ainda "valer"
    setTimeout(() => this.box()?.nativeElement.focus(), 320);
  }

  onInput(v: string): void {
    this.text.set(v);
    if (!v.trim()) this.resetOverrides();
  }

  clear(): void {
    this.text.set('');
    this.resetOverrides();
    this.box()?.nativeElement.focus();
  }

  use(r: string): void {
    this.text.set(r);
    this.resetOverrides();
    this.box()?.nativeElement.focus();
  }

  dotColor(t: Transaction): string {
    const c = this.store.category(t.categoryId)?.color;
    return c ? `var(--mf-category-${c})` : 'var(--mf-text-tertiary)';
  }

  async pickCategory(): Promise<void> {
    const d = this.draft();
    if (!d) return;
    const id = await openPicker(this.modal, {
      title: 'Categoria',
      selected: d.categoryId,
      searchable: true,
      options: this.store.categoriesOf(d.type).map((c) => ({ id: c.id, label: c.name, icon: c.icon, color: c.color })),
    });
    if (id) this.catOverride.set(id);
  }

  async pickTarget(): Promise<void> {
    const d = this.draft();
    if (!d) return;
    const cards = d.type === 'expense' ? this.store.cards().map((c) => ({ id: `card:${c.id}`, label: c.name, subtitle: c.bank, icon: 'card-outline', color: 'moradia', group: 'Cartões' })) : [];
    const accounts = this.store.activeAccounts().map((a) => ({ id: `account:${a.id}`, label: a.name, icon: 'wallet-outline', color: 'salario', group: 'Contas' }));
    const id = await openPicker(this.modal, {
      title: d.type === 'expense' ? 'Pagou com' : 'Entrou em',
      selected: d.cardId ? `card:${d.cardId}` : `account:${d.accountId}`,
      options: [...cards, ...accounts],
    });
    if (!id) return;
    const [kind, ref] = id.split(':');
    if (kind === 'card') {
      const c = this.store.card(ref);
      if (c) this.targetOverride.set({ accountId: c.accountId, cardId: c.id });
    } else this.targetOverride.set({ accountId: ref });
  }

  async pickDate(): Promise<void> {
    const d = this.draft();
    if (!d) return;
    const now = new Date();
    const opts = Array.from({ length: 8 }, (_, i) => {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i, 12);
      const label = i === 0 ? 'Hoje' : i === 1 ? 'Ontem' : day.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' });
      return { id: day.toISOString(), label: label.charAt(0).toUpperCase() + label.slice(1) };
    });
    const id = await openPicker(this.modal, { title: 'Quando', options: opts });
    if (!id) return;
    // hoje mantém o horário atual, para aparecer no topo do extrato
    this.dateOverride.set(startOfDay(new Date(id)).getTime() === startOfDay(now).getTime() ? now.toISOString() : id);
  }

  save(): void {
    const d = this.draft();
    if (!d) return;
    this.ui.tap();
    const tx = this.store.addTransaction(d);
    void this.modal.dismiss(tx, 'save');
    const value = this.store.hidden() ? HIDDEN_MASK : money(d.amount);
    void this.ui.toast({
      title: d.type === 'income' ? 'Receita lançada' : 'Gasto lançado',
      message: `${d.description} · ${value} · ${this.category()?.name ?? ''}`,
      action: { text: 'Desfazer', handler: () => void this.store.deleteTransaction(tx.id) },
    });
  }

  async fullForm(): Promise<void> {
    await this.modal.dismiss(null, 'cancel');
    await openTransactionForm(this.modal, this.ui, this.store);
  }

  close(): void {
    void this.modal.dismiss(null, 'cancel');
  }

  private resetOverrides(): void {
    this.catOverride.set(null);
    this.targetOverride.set(null);
    this.dateOverride.set(null);
  }
}

export async function openGastei(modalCtrl: ModalController): Promise<void> {
  const m = await modalCtrl.create({
    component: GasteiModal,
    cssClass: 'mf-sheet mf-gastei',
    breakpoints: [0, 1],
    initialBreakpoint: 1,
    handle: true,
  });
  await m.present();
}
