import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { MfBackDirective } from '../../core/navigation/back';
import { IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonTitle, IonToolbar, ModalController } from '@ionic/angular/standalone';
import { InboxService, InboxStatus } from '../../core/services/inbox.service';
import { StoreService } from '../../core/services/store.service';
import { UiService } from '../../core/services/ui.service';
import { openPicker } from '../../shared/components/picker.modal';

/** Atalho do iPhone ("Gastei"): URL com a chave, destino padrão e passo a passo */
@Component({
  selector: 'mf-shortcut',
  imports: [IonHeader, IonToolbar, IonTitle, IonButtons, IonBackButton, MfBackDirective, IonButton, IonContent, IonIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-header class="ion-no-border" [translucent]="true">
      <ion-toolbar>
        <ion-buttons slot="start"><ion-back-button defaultHref="/tabs/mais" text="Mais"></ion-back-button></ion-buttons>
        <ion-title>Atalho do iPhone</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content [fullscreen]="true" class="mf-page">
      <ion-header collapse="condense" class="ion-no-border"><ion-toolbar><ion-title size="large">Atalho do iPhone</ion-title></ion-toolbar></ion-header>
      <div class="body">
        <div class="pad">
          <div class="hero">
            <span class="bubble t-subhead">55 shawarma</span>
            <ion-icon name="arrow-down"></ion-icon>
            <span class="t-footnote">Diga <b>“E aí Siri, Gastei”</b> ou toque no atalho, escreva o valor e o que foi. O lançamento entra aqui sozinho quando você abrir o app.</span>
          </div>
        </div>

        @if (!inbox.supported) {
          <div class="pad"><div class="mf-card warn t-footnote">O atalho funciona com o app instalado pelo site (Vercel). Abra o Finanças pela Tela de Início.</div></div>
        } @else {
          <div class="pad">
            <p class="mf-label">Recebedor no Vercel</p>
            <div class="mf-group elevated">
              <div class="mf-row">
                <span class="lead" [style.--lead]="statusColor()"><ion-icon [name]="statusIcon()"></ion-icon></span>
                <span class="label grow status-label">{{ statusLabel() }}</span>
                <button class="mf-reset t-subhead-sb link" type="button" (click)="check()">Verificar</button>
              </div>
            </div>
            @if (status() === 'unavailable') {
              <p class="t-caption1 c-secondary note">O recebedor do Vercel não respondeu. Se você acabou de publicar, espere um minuto e toque em Verificar.</p>
            }
            @if (status() === 'not_configured') {
              <div class="mf-card steps t-footnote">
                <p class="t-subhead-sb">Ative o armazenamento (uma vez só, grátis):</p>
                <ol>
                  <li>Em <b>vercel.com</b>, abra o projeto <b>meufinanceiro</b> e vá na aba <b>Storage</b>.</li>
                  <li>Toque em <b>Create Database</b> (ou <b>Browse Marketplace</b>) e escolha <b>Upstash → Redis</b>, plano <b>Free</b>.</li>
                  <li>Conecte ao projeto <b>meufinanceiro</b> (ambiente <b>Production</b>).</li>
                  <li>Em <b>Deployments</b>, no último deploy, toque em <b>⋯ → Redeploy</b>.</li>
                </ol>
              </div>
            }
          </div>

          <div class="pad">
            <p class="mf-label">Botão de ação · tela bonita (recomendado)</p>
            <div class="mf-card url">
              <code class="t-caption1">{{ pageUrl() }}</code>
              <div class="url-actions">
                <ion-button size="small" (click)="copyPage()"><ion-icon slot="start" name="copy-outline"></ion-icon>Copiar endereço</ion-button>
              </div>
            </div>
            <div class="mf-card steps t-footnote">
              <ol>
                <li>No app <b>Atalhos</b>, abra o atalho <b>Gastei</b> e apague as ações dele (ou crie um novo).</li>
                <li>Adicione só a ação <b>Abrir URLs</b> (Abrir URL) e cole o endereço acima.</li>
                <li>Em <b>Ajustes → Botão de Ação</b>, escolha <b>Atalho → Gastei</b>.</li>
              </ol>
              <p class="c-secondary">Segure o botão: abre o Gastei com a moeda. Digite o valor, escreva o que foi e toque em Lançar. Ele entra aqui quando você abrir o app.</p>
              <p class="c-secondary">A chave deste app termina em <b>{{ keyEnd() }}</b>. A tela do botão mostra o final da chave dela embaixo; se for diferente, copie o endereço de novo e troque no atalho.</p>
            </div>
          </div>

          <div class="pad">
            <p class="mf-label">Ou: caixinha rápida do iPhone · 1 · URL do atalho</p>
            <div class="mf-card url">
              <code class="t-caption1">{{ url() }}</code>
              <div class="url-actions">
                <ion-button size="small" (click)="copy()"><ion-icon slot="start" name="copy-outline"></ion-icon>Copiar URL</ion-button>
                <ion-button size="small" class="tonal" (click)="test()">Testar</ion-button>
              </div>
              @if (testResult()) { <p class="t-footnote result">{{ testResult() }}</p> }
            </div>
            <p class="t-caption1 c-secondary note">A URL contém a sua chave secreta. Não compartilhe; quem tiver a URL consegue mandar lançamentos.</p>
          </div>

          <div class="pad">
            <p class="mf-label">Lançar em</p>
            <div class="mf-group elevated">
              <button class="mf-row" type="button" (click)="pickTarget()">
                <span class="lead" style="--lead: var(--mf-category-moradia)"><ion-icon [name]="targetIcon()"></ion-icon></span>
                <span class="label grow">Sem indicar, vai para</span><span class="value">{{ targetLabel() }}</span><ion-icon class="chev" name="chevron-forward"></ion-icon>
              </button>
            </div>
            <p class="t-caption1 c-secondary note">Para outro destino, termine a frase com o cartão ou “pix”: <i>120 mercado xp</i>, <i>30 farmácia pj</i>, <i>15 uber pix</i>.</p>
          </div>

          <div class="pad">
            <p class="mf-label">2 · Crie o atalho da caixinha</p>
            <div class="mf-card steps t-footnote">
              <ol>
                <li>Abra o app <b>Atalhos</b>, toque em <b>+</b> e dê o nome <b>Gastei</b>.</li>
                <li>Adicione a ação <b>Pedir Entrada</b> (Ask for Input): tipo <b>Texto</b>, pergunta <b>“Quanto e o quê?”</b>.</li>
                <li>Adicione <b>Obter Conteúdo do URL</b> (Get Contents of URL) e cole a URL acima. Toque em <b>Mostrar Mais</b>:
                  <ul>
                    <li>Método: <b>POST</b></li>
                    <li>Corpo da Solicitação: <b>JSON</b></li>
                    <li>Adicionar campo → <b>Texto</b>; chave <b>texto</b>; valor: a variável <b>Entrada Fornecida</b>.</li>
                  </ul>
                </li>
                <li>Adicione <b>Mostrar Notificação</b> (Show Notification) com a variável <b>Conteúdo do URL</b>.</li>
                <li>Pronto! Experimente: <b>“E aí Siri, Gastei”</b>.</li>
              </ol>
              <p class="c-secondary">Dica: em Ajustes → Acessibilidade → Toque → <b>Tocar Atrás</b>, escolha “Gastei” para abrir com dois toques nas costas do iPhone. Também dá para colocar o atalho na Tela de Início.</p>
            </div>
          </div>

          <div class="pad">
            <p class="mf-label">O que dá para escrever</p>
            <div class="mf-list">
              @for (e of examples; track e[0]) {
                <div class="ex"><code class="t-subhead-sb">{{ e[0] }}</code><span class="t-footnote c-secondary">{{ e[1] }}</span></div>
              }
            </div>
          </div>

          <div class="pad">
            <ion-button expand="block" class="tonal" (click)="pull()"><ion-icon slot="start" name="refresh-outline"></ion-icon>Buscar lançamentos agora</ion-button>
            <ion-button expand="block" fill="clear" color="danger" (click)="regenerate()">Gerar nova chave</ion-button>
          </div>
        }
      </div>
    </ion-content>
  `,
  styles: `
    .body { display: flex; flex-direction: column; gap: 20px; padding: 4px 0 calc(110px + env(safe-area-inset-bottom)); }
    .pad { padding: 0 16px; display: flex; flex-direction: column; gap: 8px; }
    .hero { display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; padding: 20px; border-radius: var(--mf-radius-xl); background: var(--ion-card-background); box-shadow: var(--mf-elevation-sm); }
    .hero ion-icon { color: var(--mf-text-tertiary); }
    .bubble { padding: 8px 14px; border-radius: 18px 18px 4px 18px; background: var(--ion-color-primary); color: #fff; font-weight: 600; }
    .warn { color: var(--ion-color-warning-shade); }
    .url { display: flex; flex-direction: column; gap: 10px; }
    .url code { word-break: break-all; padding: 10px; border-radius: 10px; background: var(--ion-color-step-50); color: var(--ion-text-color); }
    .url-actions { display: flex; gap: 8px; }
    .result { margin: 0; white-space: pre-line; }
    .note { margin: 0 4px; }
    .steps ol, .steps ul { margin: 6px 0; padding-left: 20px; display: flex; flex-direction: column; gap: 6px; }
    .steps p { margin: 4px 0 0; }
    .ex { display: flex; flex-direction: column; gap: 2px; padding: 10px 16px; background: var(--ion-card-background); }
    .link { color: var(--ion-color-primary); flex: 0 0 auto; }
    .status-label { min-width: 0; white-space: normal; }
  `,
})
export class ShortcutPage implements OnInit {
  protected readonly inbox = inject(InboxService);
  private readonly store = inject(StoreService);
  private readonly ui = inject(UiService);
  private readonly modalCtrl = inject(ModalController);

  readonly status = signal<InboxStatus | 'checking'>('checking');
  readonly testResult = signal('');
  readonly token = computed(() => this.store.settings().quickToken);
  readonly url = computed(() => (this.token() ? `${location.origin}/api/inbox?k=${this.token()}` : ''));
  /** tela do botão de ação: a chave vai depois do #, que não é enviado ao servidor */
  readonly keyEnd = computed(() => this.token()?.slice(-4) ?? '');
  readonly pageUrl = computed(() => (this.token() ? `${location.origin}/gastei.html#k=${this.token()}` : ''));

  readonly examples: [string, string][] = [
    ['55 shawarma', 'Despesa de hoje no destino padrão'],
    ['120,90 mercado xp', 'No cartão XP'],
    ['ontem 32 uber', 'Com a data de ontem'],
    ['28/11 45 farmácia pix', 'Em outra data, saindo da conta'],
    ['+500 freela', 'Receita (também: “recebi 500 freela”)'],
    ['desfazer', 'Apaga o último que ainda não entrou no app'],
  ];

  readonly statusLabel = computed(() => ({
    checking: 'Verificando…',
    ok: 'Ativo e pronto',
    not_configured: 'Falta ativar o armazenamento',
    offline: 'Sem internet agora',
    unavailable: 'Não respondeu',
  })[this.status()]);
  readonly statusIcon = computed(() => (this.status() === 'ok' ? 'checkmark-circle' : this.status() === 'checking' ? 'time-outline' : 'alert-circle-outline'));
  readonly statusColor = computed(() => (this.status() === 'ok' ? 'var(--ion-color-success)' : this.status() === 'checking' ? 'var(--mf-text-secondary)' : 'var(--ion-color-warning)'));

  readonly target = computed(() => {
    const t = this.store.settings().quickTarget;
    const [kind, id] = (t ?? '').split(':');
    if (kind === 'card' && this.store.card(id)) return { kind, id, label: this.store.card(id)!.name };
    if (kind === 'account' && this.store.account(id)) return { kind, id, label: this.store.account(id)!.name };
    const c = this.store.cards()[0];
    if (c) return { kind: 'card', id: c.id, label: c.name };
    const a = this.store.activeAccounts()[0];
    return { kind: 'account', id: a?.id ?? '', label: a?.name ?? 'Selecionar' };
  });
  readonly targetLabel = computed(() => this.target().label);
  readonly targetIcon = computed(() => (this.target().kind === 'card' ? 'card-outline' : 'wallet-outline'));

  ngOnInit(): void {
    if (!this.inbox.supported) return;
    this.inbox.ensureToken();
    void this.check();
  }

  async check(): Promise<void> {
    this.status.set('checking');
    this.status.set(await this.inbox.status());
  }

  async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.url());
      await this.ui.toast({ title: 'URL copiada', message: 'Cole no atalho, em “Obter Conteúdo do URL”.' });
    } catch {
      await this.ui.toast({ title: 'Não consegui copiar', message: 'Toque e segure a URL para copiar.', tone: 'warning' });
    }
  }

  async copyPage(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.pageUrl());
      await this.ui.toast({ title: 'Endereço copiado', message: 'Cole no atalho, na ação “Abrir URLs”.' });
    } catch {
      await this.ui.toast({ title: 'Não consegui copiar', message: 'Toque e segure o endereço para copiar.', tone: 'warning' });
    }
  }

  async test(): Promise<void> {
    this.testResult.set('Testando…');
    this.testResult.set(await this.inbox.test());
  }

  async pickTarget(): Promise<void> {
    const hidden = this.store.hidden();
    const id = await openPicker(this.modalCtrl, {
      title: 'Lançar em',
      selected: `${this.target().kind}:${this.target().id}`,
      options: [
        ...this.store.cards().map((c) => ({ id: `card:${c.id}`, label: c.name, subtitle: 'Cartão de crédito', icon: 'card-outline', group: 'Cartões' })),
        ...this.store.activeAccounts().map((a) => ({ id: `account:${a.id}`, label: a.name, subtitle: hidden ? 'Conta' : 'Conta (débito/pix)', icon: a.icon, color: a.color, group: 'Contas' })),
      ],
    });
    if (id) this.store.updateSettings({ quickTarget: id });
  }

  async pull(): Promise<void> {
    const n = await this.inbox.pull();
    if (!n) await this.ui.toast({ title: 'Nada novo', message: this.inbox.lastError() === 'not_configured' ? 'Falta ativar o armazenamento no Vercel.' : 'Nenhum lançamento esperando.' });
  }

  async regenerate(): Promise<void> {
    const ok = await this.ui.confirm({
      header: 'Gerar nova chave?',
      message: 'A URL antiga para de funcionar. Você vai precisar colar a nova URL no atalho.',
      confirmText: 'Gerar',
      destructive: true,
    });
    if (!ok) return;
    this.inbox.regenerate();
    this.testResult.set('');
    await this.ui.toast({ title: 'Nova chave gerada', message: 'Copie a URL e atualize o atalho.' });
  }
}
