import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, signal } from '@angular/core';
import { IonContent, IonIcon, ModalController } from '@ionic/angular/standalone';
import { Transaction, TxType } from '../../core/models/models';
import { InboxService } from '../../core/services/inbox.service';
import { StoreService } from '../../core/services/store.service';
import { UiService } from '../../core/services/ui.service';
import { money, startOfDay } from '../../core/utils/format';
import { CoinHeroComponent } from '../../shared/components/coin-hero.component';
import { openPicker } from '../../shared/components/picker.modal';
import { MoneyPipe } from '../../shared/pipes/money.pipe';
import { TxPreset, openTransactionForm, pickInstallments } from '../transactions/transaction-form.modal';

type Draft = Omit<Transaction, 'id' | 'createdAt'>;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'del'] as const;
type Key = (typeof KEYS)[number];

/** Gastei — valor no teclado da tela, descrição com sugestões, categoria automática */
@Component({
  selector: 'mf-gastei',
  imports: [IonContent, IonIcon, CoinHeroComponent, MoneyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    <ion-content class="mf-page" [scrollY]="true">
      <div class="wrap">
        <div class="bar">
          @if (!done()) {
            <button class="mf-reset pill" type="button" (click)="details.set(!details())">{{ details() ? 'Menos detalhes' : 'Mais detalhes' }}</button>
          } @else { <span></span> }
          <button class="mf-reset close" type="button" aria-label="Fechar" (click)="close()"><ion-icon name="close"></ion-icon></button>
        </div>

        <mf-coin-hero [state]="done() ? 'win' : 'idle'" [size]="done() ? 150 : 118" [style.--h]="done() ? '230px' : '150px'"></mf-coin-hero>

        @if (done(); as t) {
          <div class="ok">
            <span class="check"><ion-icon name="checkmark"></ion-icon></span>
            <h2>Registrado</h2>
            <p class="num">{{ t.type === 'income' ? '+' : '−' }} {{ doneAmount() | money }} · {{ t.description }}</p>
            <p class="sub">{{ doneMeta() }}</p>
            <div class="ok-actions">
              <button class="mf-reset ghost" type="button" (click)="undo()">Desfazer</button>
              <button class="mf-reset ghost strong" type="button" (click)="again()">Lançar outro</button>
            </div>
          </div>
        } @else {
          <div class="seg" role="tablist" aria-label="Tipo">
            <button class="mf-reset" type="button" role="tab" [class.out]="type() === 'expense'" [attr.aria-selected]="type() === 'expense'" (click)="setType('expense')">Saída</button>
            <button class="mf-reset" type="button" role="tab" [class.in]="type() === 'income'" [attr.aria-selected]="type() === 'income'" (click)="setType('income')">Entrada</button>
          </div>

          <div class="value">
            <span class="q" [class.in]="type() === 'income'">{{ type() === 'income' ? 'Quanto entrou?' : 'Quanto foi?' }}</span>
            <span class="amount num" [class.zero]="!cents()" aria-live="polite">{{ amount() | money: 'plain' : true }}</span>
          </div>

          <div class="desc">
            <input id="gastei-desc" type="text" autocomplete="off" enterkeyhint="done" [placeholder]="type() === 'income' ? 'De onde veio? ex.: freela' : 'O que foi? ex.: café'"
              aria-label="Descrição" [value]="desc()" (input)="onDesc($any($event.target).value)" (keydown.enter)="$any($event.target).blur()">
            <button class="mf-reset cat" type="button" [style.--c]="catColor()" (click)="pickCategory()">
              @if (category(); as c) { <ion-icon [name]="c.icon"></ion-icon>{{ c.name }} } @else { Categoria }
              <ion-icon class="dn" name="chevron-down"></ion-icon>
            </button>
          </div>

          @if (suggestions().length) {
            <div class="sugg">
              @for (s of suggestions(); track s.text) { <button class="mf-reset chip" type="button" (click)="useSuggestion(s)">{{ s.text }}</button> }
            </div>
          }

          @if (details()) {
            <div class="more">
              <button class="mf-reset chip strong" type="button" (click)="pickTarget()"><ion-icon name="card-outline"></ion-icon>{{ targetLabel() }}</button>
              <button class="mf-reset chip strong" type="button" (click)="pickDate()"><ion-icon name="calendar-outline"></ion-icon>{{ dateLabel() }}</button>
              @if (type() === 'expense') {
                <button class="mf-reset chip strong" type="button" (click)="pickParts()"><ion-icon name="layers-outline"></ion-icon>{{ partsLabel() }}</button>
              }
              <button class="mf-reset chip strong" type="button" (click)="fullForm()"><ion-icon name="create-outline"></ion-icon>Mais opções</button>
            </div>
          }

          <div class="pad" role="group" aria-label="Teclado numérico">
            @for (k of keys; track k) {
              <button class="mf-reset key" type="button" (click)="press(k)" [attr.aria-label]="k === 'del' ? 'Apagar' : k">
                @if (k === 'del') { <ion-icon name="backspace-outline"></ion-icon> } @else { {{ k }} }
              </button>
            }
          </div>

          <button class="mf-reset go" type="button" [disabled]="!cents()" (click)="save()">{{ type() === 'income' ? 'Lançar entrada' : installments() > 1 ? 'Lançar em ' + installments() + 'x' : 'Lançar' }}</button>
        }
      </div>
    </ion-content>
  `,
  styles: `
    ion-content { --background: radial-gradient(120% 60% at 50% 0%, #10241d 0%, var(--ion-background-color) 60%); }
    .wrap { display: flex; flex-direction: column; gap: 10px; padding: 12px 16px calc(18px + env(safe-area-inset-bottom)); min-height: 100%; }
    .bar { display: flex; justify-content: space-between; align-items: center; height: 36px; }
    .pill { height: 32px; padding: 0 14px; border-radius: 16px; background: rgba(255, 255, 255, 0.08); color: var(--ion-text-color); font-size: 13px; font-weight: 600; }
    .close { width: 34px; height: 34px; border-radius: 17px; background: rgba(255, 255, 255, 0.08); display: grid; place-items: center; font-size: 18px; color: var(--mf-text-secondary); }

    .seg { align-self: center; display: flex; padding: 3px; border-radius: 20px; background: rgba(255, 255, 255, 0.07); }
    .seg button { height: 32px; min-width: 96px; padding: 0 16px; border-radius: 16px; font-size: 14px; font-weight: 600; color: var(--mf-text-secondary); text-align: center; transition: background 150ms, color 150ms; }
    .seg .out { background: #f87171; color: #2a0a0a; }
    .seg .in { background: var(--ion-color-primary); color: var(--ion-color-primary-contrast); }

    .value { display: flex; flex-direction: column; align-items: center; gap: 2px; }
    .q { font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #fca5a5; }
    .q.in { color: var(--ion-color-primary); }
    .amount { font-size: 44px; line-height: 50px; font-weight: 700; }
    .amount.zero { color: var(--mf-text-tertiary); }

    .desc { display: flex; gap: 8px; align-items: center; height: 48px; padding: 0 6px 0 14px; border-radius: 14px; background: var(--ion-card-background); border: 1px solid var(--ion-border-color); }
    .desc input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--ion-text-color); font: 500 16px var(--ion-font-family); }
    .desc input::placeholder { color: var(--mf-text-tertiary); font-weight: 400; }
    .cat { --c: var(--mf-text-secondary); display: inline-flex; align-items: center; gap: 5px; height: 36px; padding: 0 10px; border-radius: 10px; flex: 0 0 auto; max-width: 52%;
      font-size: 13px; font-weight: 600; color: var(--ion-text-color); background: color-mix(in srgb, var(--c) 20%, var(--ion-card-background));
      white-space: nowrap; overflow: hidden; }
    .cat ion-icon { color: var(--c); font-size: 16px; flex: 0 0 auto; }
    .cat ion-icon.dn { color: var(--mf-text-tertiary); font-size: 12px; }

    .sugg, .more { display: flex; gap: 8px; overflow-x: auto; margin: 0 -16px; padding: 0 16px; scrollbar-width: none; }
    .sugg::-webkit-scrollbar, .more::-webkit-scrollbar { display: none; }
    .more { flex-wrap: wrap; overflow: visible; }
    .chip { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 13px; border-radius: 17px; font-size: 13px; font-weight: 500; white-space: nowrap;
      color: var(--ion-text-color); background: var(--ion-card-background); border: 1px solid var(--mf-border-strong); }
    .chip.strong { background: var(--ion-color-step-50); }
    .chip ion-icon { font-size: 15px; color: var(--mf-text-secondary); }

    .pad { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 2px; }
    .key { height: 50px; border-radius: 14px; background: rgba(255, 255, 255, 0.07); color: var(--ion-text-color); font-size: 22px; font-weight: 600;
      display: grid; place-items: center; transition: background 80ms, transform 80ms; }
    .key:active { background: rgba(255, 255, 255, 0.16); transform: scale(0.96); }
    .key ion-icon { font-size: 24px; }

    .go { height: 54px; border-radius: 16px; text-align: center; background: var(--ion-color-primary); color: var(--ion-color-primary-contrast);
      font-size: 17px; font-weight: 700; box-shadow: var(--mf-elevation-brand); transition: opacity 150ms, transform 100ms; }
    .go:active { transform: scale(0.98); }
    .go:disabled { opacity: 0.3; box-shadow: none; }

    .ok { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 6px; margin-top: 6px; animation: rise 0.45s 0.35s ease-out both; }
    .check { width: 58px; height: 58px; border-radius: 29px; display: grid; place-items: center; background: var(--ion-color-primary); color: var(--ion-color-primary-contrast); font-size: 32px;
      box-shadow: 0 0 0 8px rgba(52, 211, 153, 0.15); }
    .ok h2 { margin: 8px 0 0; font-size: 28px; font-weight: 800; letter-spacing: -0.02em; }
    .ok p { margin: 0; font-size: 16px; color: var(--mf-text-secondary); }
    .ok p.sub { font-size: 13px; color: var(--mf-text-tertiary); }
    .ok-actions { display: flex; gap: 10px; margin-top: 18px; width: 100%; }
    .ghost { flex: 1; height: 48px; border-radius: 14px; text-align: center; font-size: 15px; font-weight: 600; background: rgba(255, 255, 255, 0.08); color: var(--ion-text-color); }
    .ghost.strong { background: var(--ion-color-primary); color: var(--ion-color-primary-contrast); }
    @keyframes rise { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
    @media (prefers-reduced-motion: reduce) { .ok { animation: none; } }
  `,
})
export class GasteiModal implements OnDestroy {
  // não pode se chamar "modal": o Ionic usa esse nome para entregar ao componente a própria folha aberta
  // e sobrescreve o campo (aí abrir outra janela daqui quebrava com "create is not a function")
  private readonly modalCtrl = inject(ModalController);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly store = inject(StoreService);
  private readonly inbox = inject(InboxService);
  private readonly ui = inject(UiService);

  readonly keys = KEYS;
  readonly type = signal<TxType>('expense');
  /** valor digitado em centavos (2, 0, 0, 0 → R$ 20,00) */
  readonly cents = signal(0);
  readonly desc = signal('');
  readonly details = signal(false);
  /** em quantas vezes no cartão (1 = à vista) */
  readonly parts = signal(1);
  readonly done = signal<Transaction | null>(null);
  private closeTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly catOverride = signal<string | null>(null);
  private readonly targetOverride = signal<{ accountId: string; cardId?: string } | null>(null);
  private readonly dateOverride = signal<string | null>(null);

  readonly amount = computed(() => this.cents() / 100);

  /** o mesmo leitor do atalho: descrição → categoria aprendida, "nubank" → cartão, "ontem" → data */
  readonly draft = computed<Draft | null>(() => {
    const value = (this.amount() || 1).toFixed(2).replace('.', ',');
    const d = this.inbox.draft(`${this.type() === 'income' ? '+' : ''}${value} ${this.desc()}`);
    if (!d) return null;
    const out: Draft = { ...d, amount: this.amount() };
    const cat = this.catOverride();
    if (cat && this.store.category(cat)?.type === d.type) out.categoryId = cat;
    const tgt = this.targetOverride();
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
    if (!d) return 'Conta';
    if (d.cardId) return this.store.card(d.cardId)?.name ?? 'Cartão';
    return this.store.account(d.accountId)?.name ?? 'Conta';
  });
  readonly dateLabel = computed(() => this.dayLabel(this.draft()?.date));
  /** parcelas valem só para saída no cartão */
  readonly installments = computed(() => (this.type() === 'expense' && this.draft()?.cardId ? this.parts() : 1));
  readonly partsLabel = computed(() => {
    const n = this.installments();
    if (n <= 1) return 'Parcelar';
    return this.amount() && !this.store.hidden() ? `${n}x de ${money(this.amount() / n)}` : `${n}x`;
  });
  /** na compra parcelada, a confirmação mostra o total da compra */
  readonly doneAmount = computed(() => {
    const t = this.done();
    return t?.installment ? this.amount() : (t?.amount ?? 0);
  });
  readonly doneMeta = computed(() => {
    const t = this.done();
    if (!t) return '';
    const where = t.cardId ? this.store.card(t.cardId)?.name : this.store.account(t.accountId)?.name;
    const n = t.installment?.total ?? 1;
    const parts = n > 1 ? (this.store.hidden() ? `${n}x` : `${n}x de ${money(this.amount() / n)}`) : null;
    return [parts, this.store.category(t.categoryId)?.name, where, this.dayLabel(t.date)].filter(Boolean).join(' · ');
  });

  /** descrições mais usadas nos últimos 90 dias, com o último valor */
  readonly suggestions = computed(() => {
    const since = Date.now() - 90 * 86_400_000;
    const type = this.type();
    const seen = new Map<string, { text: string; n: number; amount: number }>();
    for (const t of this.store.transactions()) {
      if (t.type !== type || t.installment || new Date(t.date).getTime() < since) continue;
      const key = t.description.trim().toLowerCase();
      const cur = seen.get(key);
      if (cur) cur.n++;
      else seen.set(key, { text: t.description.trim(), n: 1, amount: t.amount });
    }
    const q = this.desc().trim().toLowerCase();
    return [...seen.values()]
      .filter((s) => !q || (s.text.toLowerCase().includes(q) && s.text.toLowerCase() !== q))
      .sort((a, b) => b.n - a.n)
      .slice(0, 8);
  });

  ngOnDestroy(): void {
    clearTimeout(this.closeTimer);
  }

  press(k: Key): void {
    this.ui.tap();
    const c = this.cents();
    if (k === 'del') this.cents.set(Math.floor(c / 10));
    else {
      const next = k === '00' ? c * 100 : c * 10 + Number(k);
      if (next <= 99_999_999_99) this.cents.set(next);
    }
  }

  /** teclado físico (computador) quando o foco não está na descrição */
  onKey(e: KeyboardEvent): void {
    if (this.done() || (e.target as HTMLElement)?.tagName === 'INPUT') return;
    if (/^\d$/.test(e.key)) this.press(e.key as Key);
    else if (e.key === 'Backspace') this.press('del');
    else if (e.key === 'Enter' && this.cents()) this.save();
  }

  setType(t: TxType): void {
    if (t === this.type()) return;
    this.type.set(t);
    this.catOverride.set(null);
    this.parts.set(1);
  }

  onDesc(v: string): void {
    this.desc.set(v);
    this.catOverride.set(null);
  }

  useSuggestion(s: { text: string; amount: number }): void {
    this.desc.set(s.text);
    this.catOverride.set(null);
    if (!this.cents()) this.cents.set(Math.round(s.amount * 100));
  }

  async pickCategory(): Promise<void> {
    const id = await openPicker(this.modalCtrl, {
      title: 'Categoria',
      selected: this.draft()?.categoryId,
      searchable: true,
      options: this.store.categoriesOf(this.type()).map((c) => ({ id: c.id, label: c.name, icon: c.icon, color: c.color })),
    });
    if (id) this.catOverride.set(id);
  }

  async pickTarget(): Promise<void> {
    const d = this.draft();
    const cards = this.type() === 'expense' ? this.store.cards().map((c) => ({ id: `card:${c.id}`, label: c.name, subtitle: c.bank, icon: 'card-outline', color: 'moradia', group: 'Cartões' })) : [];
    const accounts = this.store.activeAccounts().map((a) => ({ id: `account:${a.id}`, label: a.name, icon: 'wallet-outline', color: 'salario', group: 'Contas' }));
    const id = await openPicker(this.modalCtrl, {
      title: this.type() === 'expense' ? 'Pagou com' : 'Entrou em',
      selected: d?.cardId ? `card:${d.cardId}` : d ? `account:${d.accountId}` : null,
      options: [...cards, ...accounts],
    });
    if (!id) return;
    const [kind, ref] = id.split(':');
    if (kind === 'card') {
      const c = this.store.card(ref);
      if (c) this.targetOverride.set({ accountId: c.accountId, cardId: c.id });
    } else {
      // parcelas só existem no cartão
      this.targetOverride.set({ accountId: ref });
      this.parts.set(1);
    }
  }

  async pickParts(): Promise<void> {
    const r = await pickInstallments(this.modalCtrl, this.store, this.ui, { amount: this.amount(), parts: this.parts(), cardId: this.draft()?.cardId });
    if (!r) return;
    const c = this.store.card(r.cardId);
    if (c) this.targetOverride.set({ accountId: c.accountId, cardId: c.id });
    this.parts.set(r.parts);
  }

  async pickDate(): Promise<void> {
    const now = new Date();
    const opts = Array.from({ length: 8 }, (_, i) => {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i, 12);
      const label = i === 0 ? 'Hoje' : i === 1 ? 'Ontem' : day.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' });
      return { id: day.toISOString(), label: label.charAt(0).toUpperCase() + label.slice(1) };
    });
    const id = await openPicker(this.modalCtrl, { title: 'Quando', options: opts });
    if (!id) return;
    this.dateOverride.set(startOfDay(new Date(id)).getTime() === startOfDay(now).getTime() ? now.toISOString() : id);
  }

  save(): void {
    const d = this.draft();
    if (!d || !this.cents()) return;
    this.ui.tap();
    const n = this.installments();
    const tx = n > 1 ? this.store.addInstallments(d, n)[0] : this.store.addTransaction(d);
    this.done.set(tx);
    navigator.vibrate?.(18);
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => void this.dismissSelf(tx, 'save'), 3200);
  }

  undo(): void {
    const t = this.done();
    clearTimeout(this.closeTimer);
    if (t?.installment) this.store.deleteInstallmentGroup(t.installment.group);
    else if (t) this.store.deleteTransaction(t.id);
    this.done.set(null);
  }

  again(): void {
    clearTimeout(this.closeTimer);
    this.done.set(null);
    this.cents.set(0);
    this.desc.set('');
    this.catOverride.set(null);
    this.targetOverride.set(null);
    this.dateOverride.set(null);
    this.parts.set(1);
  }

  /** abre o formulário completo (observação, repetir todo mês...) com o que já foi digitado aqui */
  async fullForm(): Promise<void> {
    const d = this.draft();
    const preset: TxPreset = {
      type: this.type(),
      amount: this.amount(),
      description: this.desc().trim() ? d?.description : undefined,
      categoryId: d?.categoryId,
      accountId: d?.accountId,
      cardId: d?.cardId,
      date: d?.date,
      parts: this.installments(),
    };
    await this.dismissSelf(null, 'cancel');
    await openTransactionForm(this.modalCtrl, this.ui, this.store, { preset });
  }

  close(): void {
    clearTimeout(this.closeTimer);
    void this.dismissSelf(this.done(), this.done() ? 'save' : 'cancel');
  }

  /** fecha esta folha (e não a que estiver aberta por cima dela) */
  private dismissSelf(data: Transaction | null, role: string): Promise<boolean> {
    const sheet = this.host.nativeElement.closest('ion-modal');
    return sheet ? sheet.dismiss(data, role) : this.modalCtrl.dismiss(data, role);
  }

  private dayLabel(iso: string | undefined): string {
    if (!iso) return 'Hoje';
    const diff = Math.round((startOfDay(new Date()).getTime() - startOfDay(new Date(iso)).getTime()) / 86_400_000);
    if (diff === 0) return 'Hoje';
    if (diff === 1) return 'Ontem';
    const dt = new Date(iso);
    return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}`;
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
