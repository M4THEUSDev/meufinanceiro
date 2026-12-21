import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { MfBackDirective } from '../../core/navigation/back';
import {
  IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonSpinner, IonTitle, IonToggle, IonToolbar, ModalController, NavController,
} from '@ionic/angular/standalone';
import { StoreService, defaultFilters } from '../../core/services/store.service';
import { UiService } from '../../core/services/ui.service';
import { HIDDEN_MASK, money, round2, shortDate, uid } from '../../core/utils/format';
import { BANKS, ParsedStatement, decodeStatement, learnKey, parseStatement } from '../../core/utils/statement';
import { PlanRow, RowInfo, buildRows, openInvoiceAfter, planImport, settleInvoice } from '../../core/utils/statement-import';
import { CategoryIconComponent } from '../../shared/components/category-icon.component';
import { openPicker } from '../../shared/components/picker.modal';

interface Tag {
  text: string;
  tone: 'ok' | 'info' | 'warn' | 'mute';
}

interface Line {
  row: PlanRow;
  tags: Tag[];
}

const short = (s: string, n = 24) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Importar extrato ou fatura (OFX / CSV) — tudo processado no próprio aparelho */
@Component({
  selector: 'mf-import',
  imports: [IonHeader, IonToolbar, IonTitle, IonButtons, IonBackButton, MfBackDirective, IonButton, IonContent, IonIcon, IonSpinner, IonToggle, CategoryIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './import.page.html',
  styleUrl: './import.page.scss',
})
export class ImportPage {
  protected readonly store = inject(StoreService);
  private readonly ui = inject(UiService);
  private readonly modal = inject(ModalController);
  private readonly nav = inject(NavController);
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('file');

  readonly fileName = signal('');
  readonly parsed = signal<ParsedStatement | null>(null);
  readonly rows = signal<PlanRow[]>([]);
  /** destino: "acc:<id>" ou "card:<id>" */
  readonly target = signal<string | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  /** fatura: as compras que o banco já recebeu o pagamento saem como pagas */
  readonly markPaid = signal(true);
  /** fatura: o saldo da conta que paga o cartão continua o mesmo depois de marcar as compras como pagas */
  readonly keepBalance = signal(true);

  readonly targetLabel = computed(() => {
    const t = this.target();
    if (!t) return 'Selecionar';
    const [kind, id] = t.split(':');
    return kind === 'card' ? (this.store.card(id)?.name ?? 'Cartão') : (this.store.account(id)?.name ?? 'Conta');
  });
  readonly isCardTarget = computed(() => this.target()?.startsWith('card:') ?? false);
  readonly card = computed(() => (this.isCardTarget() ? this.store.card(this.target()!.slice(5)) : undefined));
  /** conta que recebe os lançamentos: a escolhida ou a que paga o cartão */
  readonly accountId = computed(() => {
    const t = this.target();
    if (!t) return null;
    return this.isCardTarget() ? (this.card()?.accountId ?? null) : t.slice(4);
  });
  readonly account = computed(() => (this.accountId() ? this.store.account(this.accountId()!) : undefined));

  readonly selected = computed(() => this.rows().filter((r) => r.selected && !r.duplicate));
  readonly totals = computed(() => {
    let inc = 0;
    let exp = 0;
    for (const r of this.selected()) r.amount > 0 ? (inc += r.amount) : (exp += -r.amount);
    return { inc: round2(inc), exp: round2(exp) };
  });
  readonly period = computed(() => {
    const ds = this.rows().map((r) => r.date).sort();
    return ds.length ? `${shortDate(ds[0])} a ${shortDate(ds.at(-1)!)}` : '';
  });
  readonly dupCount = computed(() => this.rows().filter((r) => r.duplicate).length);
  readonly uncategorized = computed(() => this.selected().filter((r) => !r.categoryId).length);

  /**
   * Quanto falta pagar da fatura aberta, segundo o banco. Só vale para fatura que ainda não fechou, lida num cartão:
   * é o que separa as compras já pagas das que continuam em aberto.
   */
  readonly bankOpen = computed(() => {
    const p = this.parsed();
    if (!p?.isCard || !this.card() || !p.balance || p.balance.amount >= 0 || !p.periodEnd) return null;
    const today = new Date();
    return new Date(p.periodEnd).getTime() >= new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() ? round2(-p.balance.amount) : null;
  });
  /** compras da fatura que o banco já recebeu o pagamento */
  readonly settled = computed(() => {
    const open = this.bankOpen();
    return open !== null && this.markPaid() ? settleInvoice(this.rows(), open) : null;
  });

  /** o que a importação vai fazer, com as linhas conferidas */
  readonly plan = computed(() => {
    const accountId = this.accountId();
    if (!accountId || !this.parsed()) return null;
    return planImport({
      rows: this.rows(),
      fileName: this.fileName(),
      accountId,
      card: this.card(),
      existing: this.store.transactions(),
      settled: this.settled()?.ids,
      newId: uid,
    });
  });

  /** fatura aberta no banco × a do app depois de importar */
  readonly recon = computed(() => {
    const bank = this.bankOpen();
    const plan = this.plan();
    const card = this.card();
    if (bank === null || !plan || !card) return null;
    const app = openInvoiceAfter(this.store.transactions(), plan, card.id, this.store.cardCutoff(card.id));
    const diff = round2(app - bank);
    const ok = Math.abs(diff) <= 0.05;
    let hint = '';
    if (!ok && diff > 0) {
      hint = this.markPaid()
        ? `No app há ${this.plain(diff)} a mais: lançamentos seus fora do arquivo ou compras antigas deste cartão ainda em aberto.`
        : `No app há ${this.plain(diff)} a mais. Ligue “Marcar compras já pagas” para tirar da fatura o que o banco já recebeu.`;
    } else if (!ok) hint = `Faltam ${this.plain(-diff)} no app: confira as linhas desmarcadas e se o arquivo traz todas as compras.`;
    return { bank, app, ok, hint };
  });

  /** o saldo da conta que paga o cartão, hoje e depois de marcar as compras como pagas */
  readonly balanceNote = computed(() => {
    const plan = this.plan();
    const acc = this.account();
    const out = plan?.stats.settledAmount ?? 0;
    if (!plan || !acc || !out) return null;
    const now = this.store.balanceOf(acc.id);
    return this.keepBalance()
      ? `O saldo de ${acc.name} continua ${this.plain(now)}: o saldo inicial sobe ${this.plain(out)}.`
      : `O saldo de ${acc.name} cai de ${this.plain(now)} para ${this.plain(round2(now - out))}: as compras já pagas saem da conta.`;
  });

  readonly lines = computed<Line[]>(() => {
    const info = this.plan()?.info;
    return this.rows().map((row) => ({ row, tags: this.tagsOf(row, info?.get(row.importId)) }));
  });

  readonly buttonLabel = computed(() => {
    const n = this.selected().length;
    const updates = this.plan()?.patch.length ?? 0;
    if (!n && updates) return `Marcar ${updates} ${updates === 1 ? 'compra como paga' : 'compras como pagas'}`;
    return `Importar ${n} ${n === 1 ? 'lançamento' : 'lançamentos'}`;
  });
  readonly canImport = computed(() => this.selected().length > 0 || (this.plan()?.patch.length ?? 0) > 0);

  pick(): void {
    this.fileInput()?.nativeElement.click();
  }

  async onFile(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const text = decodeStatement(await file.arrayBuffer());
      const p = parseStatement(text, file.name);
      if (!p.lines.length) {
        this.error.set('Não encontramos lançamentos neste arquivo. Use o extrato em OFX ou o CSV exportado pelo banco.');
        this.parsed.set(null);
        this.rows.set([]);
        return;
      }
      this.fileName.set(file.name);
      this.markPaid.set(true);
      this.keepBalance.set(true);
      this.parsed.set(p);
      this.target.set(this.guessTarget(p));
      this.buildRows(p);
    } catch {
      this.error.set('Não foi possível ler o arquivo. Verifique se é um extrato OFX ou CSV.');
    } finally {
      this.busy.set(false);
    }
  }

  /** a conta ou o cartão do banco é lembrado: "<banco>:<conta no arquivo>" */
  private targetKey(p: ParsedStatement): string | null {
    const bank = p.bankCode ?? p.bankName;
    return bank && p.accountId ? `${bank}:${p.accountId}` : null;
  }

  private targetExists(t: string): boolean {
    const [kind, id] = t.split(':');
    return kind === 'card' ? !!this.store.card(id) : !!this.store.account(id)?.active;
  }

  private guessTarget(p: ParsedStatement): string | null {
    const key = this.targetKey(p);
    const saved = key ? this.store.settings().importTargets?.[key] : undefined;
    if (saved && this.targetExists(saved)) return saved;
    const name = (p.bankName ?? '').toLowerCase();
    const match = (n: string) => !!name && (n.toLowerCase().includes(name) || name.includes(n.toLowerCase()));
    // se mais de um combina (dois cartões do mesmo banco, por exemplo), pergunta em vez de chutar
    if (p.isCard) {
      const cards = this.store.cards().filter((x) => match(x.bank) || match(x.name));
      return cards.length === 1 ? `card:${cards[0].id}` : null;
    }
    const accounts = this.store.activeAccounts().filter((x) => match(x.name));
    return accounts.length === 1 ? `acc:${accounts[0].id}` : null;
  }

  private rememberTarget(): void {
    const p = this.parsed();
    const t = this.target();
    const key = p ? this.targetKey(p) : null;
    if (!key || !t) return;
    const saved = this.store.settings().importTargets ?? {};
    if (saved[key] !== t) this.store.updateSettings({ importTargets: { ...saved, [key]: t } });
  }

  private buildRows(p: ParsedStatement): void {
    // aprende com o histórico: mesma descrição → mesma categoria
    const learned = new Map<string, string>();
    for (const t of [...this.store.transactions()].reverse()) learned.set(`${t.type === 'expense' ? 'e' : 'i'}:${learnKey(t.description)}`, t.categoryId);
    this.rows.set(
      buildRows(p, {
        valid: new Set(this.store.categories().map((c) => c.id)),
        learned,
        userName: this.store.settings().userName,
        isImported: (id) => this.store.hasImportId(id),
      }),
    );
  }

  private tagsOf(r: PlanRow, i?: RowInfo): Tag[] {
    const tags: Tag[] = [];
    if (r.duplicate) tags.push({ text: 'já importado', tone: 'mute' });
    else if (r.reason) tags.push({ text: r.reason, tone: 'warn' });
    if (r.installment) tags.push({ text: `parcela ${r.installment.index}/${r.installment.total}`, tone: 'info' });
    if (i?.ahead) tags.push({ text: i.ahead === 1 ? '+1 parcela futura' : `+${i.ahead} parcelas futuras`, tone: 'info' });
    if (i?.action === 'link' && i.match) tags.push({ text: `confirma “${short(i.match.description)}”`, tone: 'info' });
    if (i?.action === 'update') tags.push({ text: 'passa a constar paga', tone: 'ok' });
    else if (i?.paid) tags.push({ text: 'já paga', tone: 'ok' });
    return tags;
  }

  toggle(r: PlanRow): void {
    if (r.duplicate) return;
    this.rows.update((list) => list.map((x) => (x.importId === r.importId ? { ...x, selected: !x.selected } : x)));
  }

  toggleAll(on: boolean): void {
    this.rows.update((list) => list.map((x) => (x.duplicate ? x : { ...x, selected: on ? x.selected || !x.reason : false })));
  }

  async pickCategory(r: PlanRow, ev: Event): Promise<void> {
    ev.stopPropagation();
    const type = r.amount < 0 ? 'expense' : 'income';
    const id = await openPicker(this.modal, {
      title: 'Categoria',
      selected: r.categoryId,
      searchable: true,
      options: this.store.categoriesOf(type).map((c) => ({ id: c.id, label: c.name, icon: c.icon, color: c.color })),
    });
    if (!id) return;
    // aplica a mesma categoria às linhas com descrição parecida ainda não alteradas
    const key = learnKey(r.description);
    this.rows.update((list) =>
      list.map((x) => (x.importId === r.importId || (learnKey(x.description) === key && Math.sign(x.amount) === Math.sign(r.amount)) ? { ...x, categoryId: id } : x)),
    );
  }

  async pickTarget(): Promise<void> {
    const p = this.parsed();
    const opts = [
      ...this.store.activeAccounts().map((a) => ({ id: `acc:${a.id}`, label: a.name, icon: a.icon, color: a.color, group: 'Contas' })),
      ...this.store.cards().map((c) => ({ id: `card:${c.id}`, label: c.name, icon: 'card-outline', color: 'outros' as const, group: 'Cartões de crédito' })),
      { id: '__new__', label: `Criar conta ${p?.bankName ?? ''}`.trim(), icon: 'add', color: 'salario' as const, group: 'Nova' },
    ];
    const id = await openPicker(this.modal, { title: 'Lançar em', selected: this.target(), options: opts });
    if (!id) return;
    if (id === '__new__') {
      const name = p?.bankName && Object.values(BANKS).includes(p.bankName) ? p.bankName : 'Nova conta';
      const acc = this.store.addAccount({
        name, kind: 'corrente', icon: 'business-outline', color: 'transporte', initialBalance: 0, active: true, includeInTotal: true,
      });
      this.target.set(`acc:${acc.id}`);
      await this.ui.toast({ title: 'Conta criada', message: `${name} · ajuste o saldo depois em Minhas contas`, tone: 'info' });
    } else this.target.set(id);
  }

  fmt(v: number): string {
    return this.store.hidden() ? HIDDEN_MASK : money(v, { sign: true });
  }
  /** valor sem sinal; o espaço não quebra a linha entre o "R$" e o número */
  plain(v: number): string {
    return this.store.hidden() ? HIDDEN_MASK : money(v).replace(/ /g, '\u00a0');
  }
  date(iso: string): string {
    return shortDate(iso).slice(0, 5);
  }
  cat(id: string | null) {
    return this.store.category(id ?? undefined);
  }

  async import(): Promise<void> {
    if (!this.target()) {
      await this.pickTarget();
      if (!this.target()) return;
    }
    const plan = this.plan();
    const accountId = this.accountId();
    if (!plan || !accountId) return;
    const card = this.card();
    const res = this.store.importStatement({ create: plan.create, patch: plan.patch });
    // as compras já pagas saem da conta que paga o cartão; mantendo o saldo, o saldo inicial sobe o mesmo valor
    const out = plan.stats.settledAmount;
    const acc = this.store.account(accountId);
    if (this.keepBalance() && out > 0 && acc) this.store.updateAccount(accountId, { initialBalance: round2(acc.initialBalance + out) });
    this.rememberTarget();

    const done = res.created + res.patched;
    const { created, linked, ahead } = plan.stats;
    const parts = [
      created ? `${created} ${created === 1 ? 'lançamento novo' : 'lançamentos novos'}` : '',
      linked ? `${linked} ${linked === 1 ? 'confirmado' : 'confirmados'}` : '',
      ahead ? `${ahead} ${ahead === 1 ? 'parcela futura' : 'parcelas futuras'}` : '',
    ].filter(Boolean);
    const where = card ? `${this.targetLabel()} · fatura atual ${this.plain(this.store.cardOpenAmount(card.id))}` : `em ${this.targetLabel()}`;
    await this.ui.toast({
      title: done ? (card ? 'Fatura importada' : 'Extrato importado') : 'Nada novo para importar',
      message: done ? `${parts.join(', ') || 'Compras marcadas como pagas'} · ${where}` : 'Todos os lançamentos já estavam no app.',
      tone: done ? 'success' : 'info',
    });
    if (!done) return;
    if (card) {
      void this.nav.navigateRoot('/tabs/cartoes');
      return;
    }
    const dates = this.selected().map((x) => x.date.slice(0, 10)).sort();
    this.store.filters.set({ ...defaultFilters(), period: 'custom', from: dates[0], to: dates.at(-1) });
    void this.nav.navigateRoot('/tabs/transacoes');
  }

  reset(): void {
    this.parsed.set(null);
    this.rows.set([]);
    this.fileName.set('');
    this.error.set('');
  }
}
