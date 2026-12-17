import { Directive, ElementRef, Injectable, OnDestroy, OnInit, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { NavController } from '@ionic/angular/standalone';
import { filter } from 'rxjs';

/**
 * Histórico das telas do app. As abas do Ionic têm pilhas separadas, então o "Voltar" padrão
 * levava para a raiz da aba da tela (ex.: Relatórios aberto pelo Início voltava para o Mais).
 * Aqui guardamos a ordem real das telas para o Voltar retornar de onde você veio.
 */
@Injectable({ providedIn: 'root' })
export class NavHistoryService {
  private readonly router = inject(Router);
  private readonly nav = inject(NavController);
  private stack: string[] = [];
  private goingBack = false;

  constructor() {
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd)).subscribe((e) => this.record(e.urlAfterRedirects));
  }

  private record(url: string): void {
    if (/^\/(splash|login|onboarding)/.test(url)) {
      this.stack = [];
      return;
    }
    if (this.goingBack) {
      this.goingBack = false;
      // a tela de destino já é o topo; se não for (navegação diferente), registra
      if (this.stack[this.stack.length - 1] !== url) this.stack.push(url);
      return;
    }
    if (this.stack[this.stack.length - 1] === url) return;
    // voltou para uma tela que estava logo antes (ex.: gesto de voltar do iPhone)
    if (this.stack[this.stack.length - 2] === url) {
      this.stack.pop();
      return;
    }
    this.stack.push(url);
    if (this.stack.length > 60) this.stack.splice(0, this.stack.length - 60);
  }

  /** tela anterior dentro do app, se houver */
  previous(): string | null {
    return this.stack.length > 1 ? this.stack[this.stack.length - 2] : null;
  }

  /** volta para a tela anterior; sem histórico, vai para `fallback` */
  back(fallback = '/tabs/inicio'): void {
    const prev = this.previous();
    this.goingBack = true;
    if (prev) this.stack.pop();
    void this.nav.navigateBack(prev ?? fallback);
  }
}

/** Faz todo <ion-back-button> voltar para a tela de onde você veio */
@Directive({ selector: 'ion-back-button' })
export class MfBackDirective implements OnInit, OnDestroy {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly history = inject(NavHistoryService);
  private readonly onClick = (ev: Event) => {
    ev.preventDefault();
    ev.stopImmediatePropagation();
    this.history.back(this.el.nativeElement.getAttribute('defaulthref') ?? (this.el.nativeElement as HTMLIonBackButtonElement).defaultHref ?? '/tabs/inicio');
  };

  ngOnInit(): void {
    // na fase de captura, antes do tratamento padrão do Ionic
    this.el.nativeElement.addEventListener('click', this.onClick, true);
  }

  ngOnDestroy(): void {
    this.el.nativeElement.removeEventListener('click', this.onClick, true);
  }
}
