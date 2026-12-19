/**
 * Opções para abrir um formulário como folha do iOS (estilo cartão): a folha fica abaixo do relógio e da
 * Dynamic Island, a tela de trás encolhe e dá para fechar puxando para baixo.
 *
 * Sem `presentingElement` o iOS abre a janela em tela cheia: o cabeçalho (Cancelar / Salvar / OK) ficava
 * atrás do relógio, onde o toque não chega, e não havia como sair da tela.
 * Aberta de dentro de outra folha, empilha sobre ela.
 */
export function cardModal(): { cssClass: string; presentingElement?: HTMLElement } {
  const open = document.querySelectorAll<HTMLElement>('ion-modal.modal-card:not(.overlay-hidden)');
  const presenting = open[open.length - 1] ?? document.querySelector<HTMLElement>('ion-tabs');
  return { cssClass: 'mf-card-modal', presentingElement: presenting ?? undefined };
}
