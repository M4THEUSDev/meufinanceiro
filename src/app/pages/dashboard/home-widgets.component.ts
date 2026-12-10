import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ActionSheetController, IonIcon } from '@ionic/angular/standalone';
import { Goal } from '../../core/models/models';
import { StoreService } from '../../core/services/store.service';
import { UiService } from '../../core/services/ui.service';
import { MONTHS, monthKey } from '../../core/utils/format';
import { DonutComponent, DonutSegment } from '../../shared/components/donut.component';
import { MoneyPipe } from '../../shared/pipes/money.pipe';

/** frases próprias do app; uma por dia (tocar no cartão mostra a próxima) */
const QUOTES = [
  'Disciplina é lembrar do que você quer.',
  'Cada real anotado é um real sob controle.',
  'Pequenos gastos, somados, viram grandes decisões.',
  'Seu dinheiro vai para onde a sua atenção vai.',
  'Guardar hoje é escolher o seu amanhã.',
  'Quem anota, enxerga. Quem enxerga, decide.',
  'Não é sobre ganhar mais. É sobre saber para onde vai.',
  'Constância vence intensidade.',
  'O sonho fica mais perto a cada lançamento.',
  'Gastar com intenção também é economizar.',
  'Um dia de cada vez, um real de cada vez.',
  'Liberdade financeira começa com um hábito pequeno.',
  'Antes de comprar, pergunte: isso me aproxima do meu sonho?',
  'O que é medido melhora.',
];

const SONHO_KEY = 'mf:sonho';
const DAY = 86400000;

interface SonhoPrefs {
  goalId?: string;
  photo?: string;
}

function readSonho(): SonhoPrefs {
  try {
    return JSON.parse(localStorage.getItem(SONHO_KEY) ?? '{}') as SonhoPrefs;
  } catch {
    return {};
  }
}

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Cartões do Início: frase do dia, gastos do mês, meu sonho e sequência */
@Component({
  selector: 'mf-home-widgets',
  imports: [IonIcon, DonutComponent, MoneyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="grid">
      <!-- Frase do dia -->
      <button class="mf-reset w quote" type="button" (click)="nextQuote()" aria-label="Próxima frase">
        <span class="tag"><i></i>MEUFINANCEIRO</span>
        <span class="qt">{{ quote() }}</span>
        <span class="glow" aria-hidden="true"></span>
        <img class="coin" src="coin.svg" alt="" draggable="false" />
      </button>

      <!-- Gastos do mês -->
      <button class="mf-reset w spend" type="button" (click)="go('/tabs/mais/relatorios')" [attr.aria-label]="'Gastos de ' + monthName">
        <mf-donut [segments]="segments()" [size]="132" [inner]="0.8" [gap]="0.1">
          <span class="mn">{{ monthName }}</span>
          <span class="tot num">{{ spent() | money: 'int' }}</span>
          <span class="lbl">gastos</span>
        </mf-donut>
      </button>

      <!-- Meu sonho -->
      @if (dream(); as d) {
        <div class="w dream" [class.photo]="!!photo()" [style.background-image]="photo() ? 'url(' + photo() + ')' : null">
          <button class="mf-reset hit" type="button" (click)="go('/tabs/mais/metas/' + d.goal.id)" [attr.aria-label]="'Meta ' + d.goal.name"></button>
          <button class="mf-reset more" type="button" (click)="dreamMenu()" aria-label="Opções do sonho"><ion-icon name="ellipsis-horizontal"></ion-icon></button>
          <span class="tag">MEU SONHO</span>
          <span class="dn">{{ d.goal.name }}</span>
          <span class="row"><span class="bar"><span [style.width.%]="d.pct"></span></span><b class="num">{{ d.pct }}%</b></span>
          <span class="amt num">{{ d.saved | money }} de {{ d.goal.target | money }}</span>
        </div>
      } @else {
        <button class="mf-reset w dream empty" type="button" (click)="go('/tabs/mais/metas')">
          <span class="tag">MEU SONHO</span>
          <span class="dn">Qual é o seu sonho?</span>
          <span class="amt">Crie uma meta e acompanhe aqui, com foto e tudo.</span>
        </button>
      }

      <!-- Sequência -->
      <button class="mf-reset w streak" type="button" (click)="go('/tabs/transacoes')" aria-label="Sequência de dias lançando">
        <span class="left">
          <span class="sh"><ion-icon name="flame"></ion-icon>Sequência</span>
          <span class="big"><b class="num">{{ streak().days }}</b>{{ streak().days === 1 ? 'dia' : 'dias' }}</span>
          <span class="today">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5" class="bg" /><circle cx="12" cy="12" r="9.5" class="fg" [attr.stroke-dasharray]="streak().ring + ' 60'" /></svg>
            {{ streak().todayLabel }}
          </span>
        </span>
        <span class="heat" aria-hidden="true">
          @for (c of heat(); track $index) { <i [class]="'l' + c"></i> }
        </span>
      </button>
    </div>
  `,
  styles: `
    :host { display: block; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .w {
      position: relative; overflow: hidden; border-radius: 24px; text-align: left; width: 100%;
      background: var(--ion-card-background); border: var(--mf-card-border);
    }
    .w:active { transform: scale(0.985); }
    .tag { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 800; letter-spacing: 0.1em; color: #34d399; }
    .tag i { width: 6px; height: 6px; border-radius: 3px; background: #34d399; }

    .quote { aspect-ratio: 1; padding: 14px; display: flex; flex-direction: column; gap: 8px; background: radial-gradient(90% 70% at 90% 100%, #123326 0%, var(--ion-card-background) 70%); }
    .qt { position: relative; z-index: 1; font-size: 15px; line-height: 19px; font-weight: 700; max-width: 92%; }
    .glow { position: absolute; right: -30px; bottom: -30px; width: 140px; height: 140px; border-radius: 50%; background: radial-gradient(circle, rgba(52, 211, 153, 0.45), rgba(52, 211, 153, 0) 65%); }
    .coin { position: absolute; right: -10px; bottom: -12px; width: 92px; height: 92px; filter: drop-shadow(0 8px 14px rgba(0, 0, 0, 0.5)); transform: rotate(-12deg); animation: bob 4s ease-in-out infinite; }
    @keyframes bob { 0%, 100% { transform: rotate(-12deg) translateY(0); } 50% { transform: rotate(-8deg) translateY(-4px); } }

    .spend { aspect-ratio: 1; display: grid; place-items: center; }
    .mn { font-size: 11px; font-weight: 700; color: #34d399; }
    .tot { font-size: 19px; line-height: 24px; font-weight: 800; letter-spacing: -0.02em; }
    .lbl { font-size: 11px; color: var(--mf-text-secondary); }

    .dream {
      grid-column: 1 / -1; min-height: 150px; padding: 16px; display: flex; flex-direction: column; justify-content: flex-end; gap: 4px;
      background: radial-gradient(120% 120% at 100% 0%, #1f4c3c 0%, #12231d 45%, var(--ion-card-background) 80%) center / cover no-repeat;
      color: #fff;
    }
    .dream.photo { min-height: 170px; }
    .dream.photo::before { content: ''; position: absolute; inset: 0; background: linear-gradient(180deg, rgba(0, 0, 0, 0.05) 0%, rgba(0, 0, 0, 0.35) 45%, rgba(0, 0, 0, 0.82) 100%); }
    .dream > * { position: relative; }
    .dream .hit { position: absolute; inset: 0; z-index: 1; }
    .dream .more { position: absolute; top: 10px; right: 10px; z-index: 2; width: 34px; height: 34px; border-radius: 17px; display: grid; place-items: center; background: rgba(0, 0, 0, 0.35); color: #fff; font-size: 18px; }
    .dn { font-size: 22px; line-height: 28px; font-weight: 800; letter-spacing: -0.01em; text-shadow: 0 1px 8px rgba(0, 0, 0, 0.4); }
    .row { display: flex; align-items: center; gap: 12px; margin-top: 6px; }
    .bar { flex: 1; height: 6px; border-radius: 3px; background: rgba(255, 255, 255, 0.25); overflow: hidden; }
    .bar span { display: block; height: 100%; border-radius: 3px; background: #34d399; }
    .row b { font-size: 15px; }
    .amt { font-size: 13px; font-weight: 600; color: rgba(255, 255, 255, 0.85); }
    .dream.empty .amt { font-weight: 400; color: var(--mf-text-secondary); }

    .streak { grid-column: 1 / -1; padding: 16px; display: flex; gap: 14px; align-items: stretch; }
    .left { display: flex; flex-direction: column; justify-content: space-between; flex: 0 0 auto; }
    .sh { display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 600; color: var(--mf-text-secondary); ion-icon { color: #fb923c; font-size: 17px; } }
    .big { display: flex; align-items: baseline; gap: 6px; font-size: 14px; color: var(--mf-text-secondary); b { font-size: 44px; line-height: 50px; font-weight: 800; color: var(--ion-text-color); letter-spacing: -0.03em; } }
    .today { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; white-space: nowrap; }
    .today svg { width: 22px; height: 22px; transform: rotate(-90deg); flex: 0 0 auto; }
    .today circle { fill: none; stroke-width: 3; }
    .today .bg { stroke: var(--ion-color-step-50); }
    .today .fg { stroke: #34d399; stroke-linecap: round; }
    .heat { flex: 1; min-width: 0; display: grid; grid-template-rows: repeat(7, auto); grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 3px; align-self: center; }
    .heat i { display: block; aspect-ratio: 1; border-radius: 3px; background: var(--ion-color-step-50); }
    .heat i.l1 { background: #1e5a45; }
    .heat i.l2 { background: #2f9a71; }
    .heat i.l3 { background: #6ee7b7; }
    .heat i.l9 { background: transparent; }
    @media (prefers-reduced-motion: reduce) { .coin { animation: none; } }
  `,
})
export class HomeWidgetsComponent {
  protected readonly store = inject(StoreService);
  private readonly router = inject(Router);
  private readonly sheet = inject(ActionSheetController);
  private readonly ui = inject(UiService);

  private readonly month = monthKey(new Date());
  readonly monthName = MONTHS[new Date().getMonth()].charAt(0).toUpperCase() + MONTHS[new Date().getMonth()].slice(1);

  // ---------- frase ----------
  private readonly dayIndex = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / DAY);
  private readonly quoteOffset = signal(0);
  readonly quote = computed(() => QUOTES[(this.dayIndex + this.quoteOffset()) % QUOTES.length]);
  nextQuote(): void {
    this.quoteOffset.update((n) => n + 1);
  }

  // ---------- gastos do mês ----------
  readonly spent = computed(() => this.store.summary(this.month).expense);
  readonly segments = computed<DonutSegment[]>(() => {
    const list = this.store.categorySpend(this.month, 'expense');
    const top = list.slice(0, 5).map((c) => ({ value: c.total, color: c.category.color as string }));
    const rest = list.slice(5).reduce((s, c) => s + c.total, 0);
    return rest > 0 ? [...top, { value: rest, color: 'outros' }] : top;
  });

  // ---------- meu sonho ----------
  private readonly prefs = signal<SonhoPrefs>(readSonho());
  readonly photo = computed(() => this.prefs().photo ?? null);
  readonly dream = computed(() => {
    const goals = this.store.goals();
    const chosen = goals.find((g) => g.id === this.prefs().goalId);
    const goal: Goal | undefined =
      chosen ?? [...goals].filter((g) => !g.completedAt).sort((a, b) => b.target - a.target)[0] ?? goals[0];
    if (!goal) return null;
    const saved = this.store.goalSaved(goal);
    const pct = goal.target ? Math.min(100, Math.round((saved / goal.target) * 100)) : 0;
    return { goal, saved, pct };
  });

  private savePrefs(p: SonhoPrefs): boolean {
    try {
      localStorage.setItem(SONHO_KEY, JSON.stringify(p));
      this.prefs.set(p);
      return true;
    } catch {
      return false;
    }
  }

  async dreamMenu(): Promise<void> {
    const goals = this.store.goals();
    const buttons = [
      { text: this.photo() ? 'Trocar foto' : 'Escolher foto', handler: () => void this.pickPhoto() },
      ...(goals.length > 1 ? [{ text: 'Escolher outra meta', handler: () => void this.pickGoal() }] : []),
      ...(this.photo() ? [{ text: 'Remover foto', role: 'destructive', handler: () => void this.savePrefs({ ...this.prefs(), photo: undefined }) }] : []),
      { text: 'Cancelar', role: 'cancel' },
    ];
    const s = await this.sheet.create({ header: 'Meu sonho', buttons });
    await s.present();
  }

  private async pickGoal(): Promise<void> {
    const current = this.dream()?.goal.id;
    const s = await this.sheet.create({
      header: 'Qual meta é o seu sonho?',
      buttons: [
        ...this.store.goals().map((g) => ({ text: (g.id === current ? '✓ ' : '') + g.name, handler: () => void this.savePrefs({ ...this.prefs(), goalId: g.id }) })),
        { text: 'Cancelar', role: 'cancel' },
      ],
    });
    await s.present();
  }

  /** a foto fica só neste aparelho, reduzida (≈100 KB) */
  private pickPhoto(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const url = await shrink(file, 900, 0.72);
        if (!this.savePrefs({ ...this.prefs(), photo: url })) await this.ui.toast({ title: 'Não deu para salvar a foto', message: 'Tente uma imagem menor.', tone: 'warning' });
      } catch {
        await this.ui.toast({ title: 'Não consegui abrir essa imagem', tone: 'warning' });
      }
    };
    input.click();
  }

  // ---------- sequência ----------
  /** lançamentos feitos por você por dia (contas fixas geradas sozinhas não contam) */
  private readonly perDay = computed(() => {
    const map = new Map<string, number>();
    for (const t of this.store.transactions()) {
      if (t.recurringId) continue;
      const d = new Date(t.createdAt);
      if (Number.isNaN(d.getTime())) continue;
      const k = localDay(d);
      map.set(k, (map.get(k) ?? 0) + 1);
    }
    return map;
  });

  readonly streak = computed(() => {
    const map = this.perDay();
    const today = new Date();
    const todayCount = map.get(localDay(today)) ?? 0;
    const d = new Date(today);
    if (!todayCount) d.setDate(d.getDate() - 1); // a sequência continua até o fim de hoje
    let days = 0;
    while (map.get(localDay(d))) {
      days++;
      d.setDate(d.getDate() - 1);
    }
    const ring = todayCount ? 60 : 0;
    const todayLabel = todayCount ? `${todayCount} hoje` : days ? 'Lance hoje para manter' : 'Comece hoje';
    return { days, ring, todayLabel };
  });

  /** últimas 13 semanas, colunas = semanas (domingo em cima), hoje na última coluna */
  readonly heat = computed(() => {
    const map = this.perDay();
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const start = new Date(today);
    start.setDate(start.getDate() - today.getDay() - 12 * 7);
    const cells: number[] = [];
    for (let i = 0; i < 13 * 7; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      if (d > today) { cells.push(9); continue; }
      const n = map.get(localDay(d)) ?? 0;
      cells.push(n === 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : 3);
    }
    return cells;
  });

  go(url: string): void {
    void this.router.navigateByUrl(url);
  }
}

function shrink(file: File, max: number, quality: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const src = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(src);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => {
      URL.revokeObjectURL(src);
      reject(new Error('image'));
    };
    img.src = src;
  });
}
