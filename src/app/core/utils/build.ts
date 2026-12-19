/** Identificação de uma compilação: código do commit e momento em que foi gerada (ISO). */
export interface BuildInfo {
  readonly id: string;
  readonly builtAt: string;
}

/** valor padrão de quem roda em desenvolvimento (sem carimbo de compilação) */
const DEV = 'dev';

/** "19/12 20:37 · 5c31bb9" (horário de Brasília); em desenvolvimento, "desenvolvimento" */
export function buildLabel(b: BuildInfo): string {
  const t = Date.parse(b.builtAt);
  if (!b.builtAt || Number.isNaN(t)) return b.id === DEV ? 'desenvolvimento' : b.id;
  const parts = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(t);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}/${get('month')} ${get('hour')}:${get('minute')} · ${b.id}`;
}

/** a compilação publicada é diferente da que está rodando? (sem carimbo, de qualquer lado, não dá para afirmar nada) */
export function isOutdated(local: BuildInfo, published: BuildInfo | null | undefined): boolean {
  return !!published?.id && published.id !== DEV && local.id !== DEV && published.id !== local.id;
}
