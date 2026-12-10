import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { IonContent, IonHeader, IonIcon, IonRefresher, IonRefresherContent, IonToolbar, ModalController } from '@ionic/angular/standalone';
import { StoreService, billRoute } from '../../core/services/store.service';
import { MONTHS_SHORT, greeting, monthKey, round2 } from '../../core/utils/format';
import { DashboardSkeletonComponent } from '../../shared/components/dashboard-skeleton.component';
import { NotificationsModal } from '../../shared/components/notifications.modal';
import { TransactionItemComponent } from '../../shared/components/transaction-item.component';
import { MoneyPipe } from '../../shared/pipes/money.pipe';
import { openGastei } from '../gastei/gastei.modal';
import { HomeWidgetsComponent } from './home-widgets.component';

interface Pending {
  id: string;
  title: string;
  sub: string;
  icon: string;
  tone: 'warn' | 'danger' | 'ok';
  open: () => void;
}

/** Início — só o essencial: saldo, Gastei, pendências, atalhos e investimentos */
@Component({
  selector: 'mf-dashboard',
  imports: [IonHeader, IonToolbar, IonContent, IonIcon, IonRefresher, IonRefresherContent, MoneyPipe, TransactionItemComponent, DashboardSkeletonComponent, HomeWidgetsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './dashboard.page.html',
  styleUrl: './dashboard.page.scss',
})
export class DashboardPage {
  protected readonly store = inject(StoreService);
  private readonly router = inject(Router);
  private readonly modal = inject(ModalController);

  private readonly month = monthKey(new Date());
  readonly firstName = computed(() => this.store.settings().userName.split(' ')[0] || '');
  readonly greeting = greeting().replace(/,$/, this.store.settings().userName ? ',' : '');
  readonly today = (() => {
    const t = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    return t.charAt(0).toUpperCase() + t.slice(1);
  })();
  readonly monthShort = computed(() => MONTHS_SHORT[new Date().getMonth()]);
  readonly summary = computed(() => this.store.summary(this.month));

  /** barra do hero: orçamento do mês, ou o quanto da renda já saiu */
  readonly usage = computed(() => {
    const now = new Date();
    const left = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate();
    const days = left === 0 ? 'último dia do mês' : `faltam ${left} ${left === 1 ? 'dia' : 'dias'}`;
    const budgets = this.store.budgetsFor(this.month);
    if (budgets.length) {
      const planned = budgets.reduce((s, b) => s + b.limit, 0);
      const spent = round2(budgets.reduce((s, b) => s + this.store.spentInCategory(b.categoryId, this.month), 0));
      const pct = planned ? (spent / planned) * 100 : 0;
      return { pct: Math.min(100, pct), over: pct > 100, label: `${Math.round(pct)}% do orçamento do mês usado · ${days}` };
    }
    const s = this.summary();
    const pct = s.income ? (s.expense / s.income) * 100 : 0;
    return { pct: Math.min(100, pct), over: pct > 100, label: s.income ? `${Math.round(pct)}% do que entrou já saiu · ${days}` : days.charAt(0).toUpperCase() + days.slice(1) };
  });

  readonly pending = computed<Pending[]>(() => {
    const list: Pending[] = this.store
      .bills()
      .filter((b) => b.days <= 7)
      .slice(0, 3)
      .map((b) => ({
        id: `b:${b.id}`,
        title: b.days < 0 ? `${b.name} venceu` : b.days === 0 ? `${b.name} vence hoje` : b.days === 1 ? `${b.name} vence amanhã` : `${b.name} vence em ${b.days} dias`,
        sub: `${this.store.hidden() ? 'R$ •••••' : b.amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} · ${String(b.due.getDate()).padStart(2, '0')}/${String(b.due.getMonth() + 1).padStart(2, '0')}`,
        icon: b.kind === 'card' ? 'card-outline' : b.kind === 'debt' ? 'cash-outline' : 'calendar-outline',
        tone: b.days < 0 ? 'danger' : 'warn',
        open: () => this.go(billRoute(b)),
      }));
    const over = this.store.budgetsFor(this.month).filter((b) => this.store.spentInCategory(b.categoryId, this.month) > b.limit);
    if (over.length) {
      const names = over.map((b) => this.store.category(b.categoryId)?.name ?? '').filter(Boolean);
      list.push({
        id: 'budget',
        title: over.length === 1 ? `${names[0]} passou do orçamento` : `${over.length} categorias passaram do orçamento`,
        sub: over.length === 1 ? 'Veja quanto já foi no mês' : names.join(', '),
        icon: 'warning-outline',
        tone: 'danger',
        open: () => this.go('/tabs/planejamento'),
      });
    }
    return list;
  });

  readonly shortcuts = [
    { label: 'Extrato', icon: 'receipt-outline', open: () => this.go('/tabs/transacoes') },
    { label: 'Relatórios', icon: 'bar-chart-outline', open: () => this.go('/tabs/mais/relatorios') },
    { label: 'Vencimentos', icon: 'calendar-outline', open: () => void this.notifications() },
    { label: 'Investir', icon: 'trending-up-outline', open: () => this.go('/tabs/mais/investimentos') },
  ];

  readonly latest = computed(() => {
    const now = Date.now();
    return this.store.transactions().filter((t) => new Date(t.date).getTime() <= now).slice(0, 3);
  });
  readonly invTotals = this.store.investmentTotals;
  readonly investments = computed(() => [...this.store.investments()].sort((a, b) => Number(b.mine) - Number(a.mine) || this.store.investmentBalance(b) - this.store.investmentBalance(a)));

  go(url: string): void {
    void this.router.navigateByUrl(url);
  }

  openTx(id: string): void {
    this.go(`/tabs/transacoes/${id}`);
  }

  gastei(): void {
    void openGastei(this.modal);
  }

  async notifications(): Promise<void> {
    const m = await this.modal.create({ component: NotificationsModal, cssClass: 'mf-card-modal', breakpoints: [0, 0.7, 1], initialBreakpoint: 0.7 });
    await m.present();
  }

  readonly loading = signal(false);

  async refresh(ev: Event): Promise<void> {
    this.loading.set(true);
    await Promise.all([this.store.load(), new Promise((r) => setTimeout(r, 450))]);
    this.loading.set(false);
    await (ev.target as HTMLIonRefresherElement).complete();
  }
}
