import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  ActionSheetController, IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonItemOption, IonItemOptions, IonItemSliding,
  IonRefresher, IonRefresherContent, IonSearchbar, IonTitle, IonToolbar, ModalController,
} from '@ionic/angular/standalone';
import { Transaction } from '../../core/models/models';
import { StoreService, defaultFilters } from '../../core/services/store.service';
import { UiService } from '../../core/services/ui.service';
import { MONTHS, dayHeader, monthKey, monthLabel, parseMonthKey, round2, startOfDay } from '../../core/utils/format';
import { TransactionItemComponent } from '../../shared/components/transaction-item.component';
import { openPicker } from '../../shared/components/picker.modal';
import { MoneyPipe } from '../../shared/pipes/money.pipe';
import { FiltersModal } from './filters.modal';
import { confirmDeleteTransaction } from './transaction-actions';
import { openTransactionForm } from './transaction-form.modal';

interface DayGroup {
  key: string;
  label: string;
  net: number;
  items: Transaction[];
}

/** [I] Transações · Lista */
@Component({
  selector: 'mf-transactions',
  imports: [
    IonHeader, IonToolbar, IonTitle, IonButtons, IonButton, IonContent, IonIcon, IonSearchbar, IonItemSliding, IonItemOptions,
    IonItemOption, IonRefresher, IonRefresherContent, TransactionItemComponent, MoneyPipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './transactions.page.html',
  styleUrl: './transactions.page.scss',
})
export class TransactionsPage {
  protected readonly store = inject(StoreService);
  private readonly modal = inject(ModalController);
  private readonly ui = inject(UiService);
  private readonly router = inject(Router);
  private readonly actionSheet = inject(ActionSheetController);

  readonly filters = this.store.filters;
  readonly list = computed(() => this.store.filterTransactions(this.filters()));
  readonly totals = computed(() => {
    let income = 0;
    let expense = 0;
    for (const t of this.list()) t.type === 'income' ? (income += t.amount) : (expense += t.amount);
    return { income: round2(income), expense: round2(expense), net: round2(income - expense) };
  });
  readonly groups = computed<DayGroup[]>(() => {
    const map = new Map<string, DayGroup>();
    for (const t of this.list()) {
      const d = startOfDay(new Date(t.date));
      const key = d.toISOString();
      let g = map.get(key);
      if (!g) {
        g = { key, label: dayHeader(d), net: 0, items: [] };
        map.set(key, g);
      }
      g.items.push(t);
      g.net = round2(g.net + (t.type === 'income' ? t.amount : -t.amount));
    }
    return [...map.values()];
  });

  readonly periodLabel = computed(() => {
    const f = this.filters();
    switch (f.period) {
      case 'month': return monthLabel(f.month);
      case 'last3': return 'Últimos 3 meses';
      case 'year': return 'Este ano';
      case 'custom': return 'Personalizado';
      default: return 'Todo o período';
    }
  });
  readonly categoryLabel = computed(() => {
    const ids = this.filters().categoryIds;
    if (!ids.length) return 'Categoria';
    if (ids.length === 1) return this.store.category(ids[0])?.name ?? 'Categoria';
    return `${ids.length} categorias`;
  });
  readonly typeLabel = computed(() => ({ all: 'Tipo', income: 'Receitas', expense: 'Despesas' })[this.filters().type]);
  readonly extraActive = computed(() => !!this.filters().accountId);
  readonly hasFilters = computed(() => {
    const f = this.filters();
    return f.type !== 'all' || f.categoryIds.length > 0 || !!f.accountId || f.period !== 'month' || f.month !== monthKey(new Date()) || !!f.search;
  });
  readonly emptyMonth = computed(() => MONTHS[parseMonthKey(this.filters().month).getMonth()]);

  // ---------- Calendário de gastos ----------
  readonly view = signal<'lista' | 'calendario'>('lista');
  readonly weekdays = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
  /** mês mostrado no calendário (o do filtro, ou o atual quando o filtro é um intervalo) */
  readonly calMonth = computed(() => (this.filters().period === 'month' ? this.filters().month : monthKey(new Date())));
  readonly calLabel = computed(() => monthLabel(this.calMonth()));
  readonly calTotals = computed(() => {
    const s = this.store.summary(this.calMonth());
    return { income: s.income, expense: s.expense, net: round2(s.income - s.expense) };
  });
  readonly selectedDay = signal<number | null>(new Date().getDate());
  readonly calendar = computed(() => {
    const d = parseMonthKey(this.calMonth());
    const y = d.getFullYear();
    const m = d.getMonth();
    const last = new Date(y, m + 1, 0).getDate();
    const today = startOfDay(new Date()).getTime();
    const spent = new Array<number>(last + 1).fill(0);
    for (const t of this.store.txOfMonth(this.calMonth())) if (t.type === 'expense') spent[new Date(t.date).getDate()] += t.amount;
    const max = Math.max(...spent, 1);
    const cells: { day: number; level: number; future: boolean; today: boolean; amount: number }[] = [];
    for (let i = 0; i < new Date(y, m, 1).getDay(); i++) cells.push({ day: 0, level: 0, future: false, today: false, amount: 0 });
    for (let day = 1; day <= last; day++) {
      const t = new Date(y, m, day).getTime();
      const v = spent[day];
      // 4 tons: nada, pouco, médio, muito (relativo ao dia mais caro do mês)
      const level = v <= 0 ? 0 : v / max < 0.2 ? 1 : v / max < 0.5 ? 2 : 3;
      cells.push({ day, level, future: t > today, today: t === today, amount: round2(v) });
    }
    while (cells.length % 7) cells.push({ day: 0, level: 0, future: false, today: false, amount: 0 });
    return cells;
  });
  readonly dayItems = computed(() => {
    const day = this.selectedDay();
    if (!day) return null;
    const d = parseMonthKey(this.calMonth());
    const date = new Date(d.getFullYear(), d.getMonth(), day);
    if (date.getMonth() !== d.getMonth()) return null;
    const items = this.store.txOfMonth(this.calMonth()).filter((t) => new Date(t.date).getDate() === day).sort((a, b) => b.date.localeCompare(a.date));
    const net = round2(items.reduce((s, t) => s + (t.type === 'income' ? t.amount : -t.amount), 0));
    return { label: dayHeader(date), net, items };
  });

  setView(v: 'lista' | 'calendario'): void {
    this.view.set(v);
  }

  shiftMonth(delta: number): void {
    const d = parseMonthKey(this.calMonth());
    const key = monthKey(new Date(d.getFullYear(), d.getMonth() + delta, 1));
    this.filters.update((f) => ({ ...f, period: 'month', month: key }));
    this.selectedDay.set(key === monthKey(new Date()) ? new Date().getDate() : null);
  }

  pickDay(day: number): void {
    if (day) this.selectedDay.set(day);
  }

  refresh(ev: Event): void {
    // dados locais: recarrega do armazenamento e encerra o indicador
    void this.store.load().then(() => (ev.target as HTMLIonRefresherElement).complete());
  }

  search(v: string | null | undefined): void {
    this.filters.update((f) => ({ ...f, search: v ?? '' }));
  }

  async pickPeriod(): Promise<void> {
    const now = new Date();
    const months = Array.from({ length: 12 }, (_, i) => monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
    const id = await openPicker(this.modal, {
      title: 'Período',
      selected: this.filters().period === 'month' ? this.filters().month : this.filters().period,
      options: [
        ...months.map((m) => ({ id: m, label: monthLabel(m), group: 'Mês' })),
        { id: 'last3', label: 'Últimos 3 meses', group: 'Intervalos' },
        { id: 'year', label: 'Este ano', group: 'Intervalos' },
        { id: 'all', label: 'Todo o período', group: 'Intervalos' },
      ],
    });
    if (!id) return;
    if (id === 'last3' || id === 'year' || id === 'all') this.filters.update((f) => ({ ...f, period: id }));
    else this.filters.update((f) => ({ ...f, period: 'month', month: id }));
  }

  async pickCategory(): Promise<void> {
    await this.openFilters();
  }

  async pickType(): Promise<void> {
    const sheet = await this.actionSheet.create({
      header: 'Tipo de transação',
      buttons: [
        { text: 'Todas', handler: () => this.filters.update((f) => ({ ...f, type: 'all' })) },
        { text: 'Receitas', handler: () => this.filters.update((f) => ({ ...f, type: 'income', categoryIds: [] })) },
        { text: 'Despesas', handler: () => this.filters.update((f) => ({ ...f, type: 'expense', categoryIds: [] })) },
        { text: 'Cancelar', role: 'cancel' },
      ],
    });
    await sheet.present();
  }

  async openFilters(): Promise<void> {
    const m = await this.modal.create({ component: FiltersModal, breakpoints: [0, 0.92], initialBreakpoint: 0.92, cssClass: 'mf-sheet', handle: true });
    await m.present();
  }

  clearFilters(): void {
    this.filters.set(defaultFilters());
  }

  open(t: Transaction): void {
    void this.router.navigateByUrl(`/tabs/transacoes/${t.id}`);
  }

  async edit(t: Transaction, sliding: IonItemSliding): Promise<void> {
    await sliding.close();
    await openTransactionForm(this.modal, this.ui, this.store, { txId: t.id });
  }

  async remove(t: Transaction, sliding: IonItemSliding): Promise<void> {
    await sliding.close();
    await confirmDeleteTransaction(this.store, this.ui, t);
  }

  async add(): Promise<void> {
    await openTransactionForm(this.modal, this.ui, this.store);
  }
}
