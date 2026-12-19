import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { IonIcon, IonLabel, IonTabBar, IonTabButton, IonTabs, ModalController, NavController } from '@ionic/angular/standalone';
import { UiService } from '../../core/services/ui.service';
import { openGastei } from '../gastei/gastei.modal';

/** Menu flutuante — Início / Extrato / + Gastei / Cartões / Planejar (Mais fica na engrenagem do Início) */
@Component({
  selector: 'mf-tabs',
  imports: [IonTabs, IonTabBar, IonTabButton, IonIcon, IonLabel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-tabs>
      <ion-tab-bar slot="bottom" class="mf-tabbar" [class.hidden]="hideBar()" (ionTabButtonClick)="onTab($event)">
        <ion-tab-button tab="inicio" href="/tabs/inicio">
          <ion-icon name="home-outline"></ion-icon>
          <ion-label>Início</ion-label>
        </ion-tab-button>
        <ion-tab-button tab="transacoes" href="/tabs/transacoes">
          <ion-icon name="list-outline"></ion-icon>
          <ion-label>Extrato</ion-label>
        </ion-tab-button>
        <div class="add-slot">
          <button class="add" type="button" aria-label="Gastei: lançar um gasto" (click)="add()">
            <ion-icon name="add"></ion-icon>
          </button>
        </div>
        <ion-tab-button tab="cartoes" href="/tabs/cartoes">
          <ion-icon name="card-outline"></ion-icon>
          <ion-label>Cartões</ion-label>
        </ion-tab-button>
        <ion-tab-button tab="planejamento" href="/tabs/planejamento">
          <ion-icon name="pie-chart-outline"></ion-icon>
          <ion-label>Planejar</ion-label>
        </ion-tab-button>
      </ion-tab-bar>
    </ion-tabs>
  `,
  styles: `
    /* menu flutuante em pílula */
    ion-tab-bar.mf-tabbar {
      --background: var(--ion-tab-bar-background);
      --border: 0;
      --color: var(--mf-text-tertiary);
      --color-selected: var(--ion-color-primary);
      position: absolute; left: 14px; right: 14px; bottom: calc(10px + env(safe-area-inset-bottom));
      height: 64px; padding: 0 6px; border-radius: 32px;
      border: 1px solid var(--mf-border-strong);
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
      backdrop-filter: blur(20px) saturate(1.4);
      -webkit-backdrop-filter: blur(20px) saturate(1.4);
      overflow: visible;
      contain: none;
      z-index: 20;
    }
    ion-tab-bar.hidden { display: none; }
    ion-tab-button { --padding-top: 0; --padding-bottom: 0; --background: transparent; flex: 1; border-radius: 26px; }
    ion-tab-button ion-icon { font-size: 22px; margin-bottom: 3px; }
    ion-tab-button ion-label { font-size: 11px; line-height: 13px; font-weight: 500; margin: 0; }
    ion-tab-button.tab-selected ion-label { font-weight: 600; }
    .add-slot { flex: 1; display: flex; justify-content: center; align-items: center; }
    .add {
      width: 50px; height: 50px; border-radius: 25px; padding: 0; border: 0;
      background: var(--ion-color-primary); color: var(--ion-color-primary-contrast);
      box-shadow: var(--mf-elevation-brand); display: grid; place-items: center; cursor: pointer;
      transition: transform 120ms ease;
    }
    .add:active { transform: scale(0.92); }
    .add ion-icon { font-size: 26px; }
  `,
})
export class TabsPage {
  private readonly modal = inject(ModalController);
  private readonly ui = inject(UiService);
  private readonly router = inject(Router);
  private readonly nav = inject(NavController);
  /** telas empilhadas sem tab bar (Detalhes da transação, Acompanhar orçamento) */
  readonly hideBar = signal(false);

  constructor() {
    const check = (url: string) => this.hideBar.set(/^\/tabs\/((transacoes|planejamento)\/[^/?#]+|mais\/configuracoes)/.test(url));
    check(this.router.url);
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd)).subscribe((e) => check(e.urlAfterRedirects));
  }

  /**
   * A barra sempre leva para a tela principal da aba. O Ionic reabria a última tela que ficou na aba, e um
   * detalhe aberto a partir de outra aba (ex.: compra recente em Cartões) ficava preso nela:
   * Cartões → detalhe → Voltar → Cartões → aba Extrato → o mesmo detalhe de novo, em ciclo.
   * As telas de detalhe escondem a barra, então nada se perde ao voltar sempre para a principal.
   */
  onTab(ev: Event): void {
    const tab = (ev as CustomEvent<{ tab?: string }>).detail?.tab;
    if (!tab) return;
    ev.stopPropagation(); // o ion-tabs não chega a reabrir a última tela da aba
    const root = `/tabs/${tab}`;
    if (this.router.url.split(/[?#]/)[0] === root) return;
    void this.nav.navigateRoot(root, { animated: true, animationDirection: 'back' });
  }

  async add(): Promise<void> {
    this.ui.tap();
    await openGastei(this.modal);
  }
}
