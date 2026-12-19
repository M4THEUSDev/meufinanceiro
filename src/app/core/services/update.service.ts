import { Injectable, inject, signal } from '@angular/core';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { filter } from 'rxjs';
import { BUILD_INFO } from '../build-info';
import { BuildInfo, isOutdated } from '../utils/build';
import { UiService } from './ui.service';

/**
 * Resultado de "Buscar atualização":
 * - ready: há versão nova baixada (pronta para abrir)
 * - latest: este aparelho já está na compilação publicada
 * - stale: há compilação mais nova publicada e o service worker não a trouxe (cache preso); resolve "recarregar do zero"
 * - offline: não foi possível consultar o servidor
 */
export type UpdateCheck = 'ready' | 'latest' | 'stale' | 'offline';

const TOAST_ID = 'mf-update-toast';

/** PWA: avisa quando há uma nova versão publicada e recarrega ao tocar em "Atualizar" */
@Injectable({ providedIn: 'root' })
export class UpdateService {
  private readonly sw = inject(SwUpdate);
  private readonly ui = inject(UiService);

  /** já baixou uma versão nova que ainda não está em uso (o aviso pode ter sido dispensado ou perdido) */
  readonly ready = signal(false);

  /** compilação publicada, vista na última conferência com o servidor */
  readonly published = signal<BuildInfo | null>(null);

  init(): void {
    if (!this.sw.isEnabled) return;
    this.sw.versionUpdates.pipe(filter((e): e is VersionReadyEvent => e.type === 'VERSION_READY')).subscribe(() => {
      this.ready.set(true);
      this.prompt();
    });
    // ao voltar para o app: se a atualização já está baixada, avisa de novo (o aviso pode ter sido dispensado); senão procura uma nova
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      if (this.ready()) this.prompt();
      else void this.sw.checkForUpdate().catch(() => undefined);
    });
  }

  /** "Buscar atualização": pergunta ao service worker e, se ele não achar nada, confere no servidor qual compilação está publicada */
  async checkNow(): Promise<UpdateCheck> {
    if (this.ready()) return 'ready';
    if (this.sw.isEnabled) {
      try {
        if (await this.sw.checkForUpdate()) {
          this.ready.set(true);
          return 'ready';
        }
      } catch {
        // service worker parado ou sem internet: a conferência direta abaixo decide
      }
    }
    const published = await this.fetchPublished();
    if (!published) return 'offline';
    this.published.set(published);
    return isOutdated(BUILD_INFO, published) ? 'stale' : 'latest';
  }

  /** troca para a versão baixada e recarrega o app */
  async apply(): Promise<void> {
    try {
      await this.sw.activateUpdate();
    } catch {
      // sem service worker: basta recarregar
    }
    document.location.reload();
  }

  /** "Recarregar do zero": remove o service worker e o cache de arquivos e baixa tudo de novo (os dados do app não são tocados) */
  async reset(): Promise<void> {
    try {
      const registrations = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
      await Promise.all(registrations.map((r) => r.unregister()));
      if ('caches' in window) await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
    } catch {
      // segue para o recarregamento mesmo assim
    }
    document.location.reload();
  }

  private prompt(): void {
    if (document.getElementById(TOAST_ID)) return; // o aviso ainda está na tela
    void this.ui.toast({
      id: TOAST_ID,
      title: 'Nova versão disponível',
      message: 'Toque em Atualizar para usar a versão mais recente. Se fechar, ela entra na próxima vez que abrir o app.',
      tone: 'info',
      duration: 0, // fica na tela até tocar em Atualizar (ou arrastar para fechar)
      action: { text: 'Atualizar', handler: () => void this.apply() },
    });
  }

  /** lê o carimbo da compilação publicada, passando por cima do cache do app e do navegador */
  private async fetchPublished(): Promise<BuildInfo | null> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(`/build.json?t=${Date.now()}`, { cache: 'no-store', headers: { 'ngsw-bypass': 'true' }, signal: ctrl.signal });
      if (!res.ok) return null;
      const body = (await res.json()) as Partial<BuildInfo>;
      return typeof body.id === 'string' ? { id: body.id, builtAt: typeof body.builtAt === 'string' ? body.builtAt : '' } : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
