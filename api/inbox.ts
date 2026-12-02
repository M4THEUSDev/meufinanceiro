/**
 * Recebedor do atalho "Gastei" (iPhone/Siri).
 *
 * POST /api/inbox?k=CHAVE   corpo: JSON {"texto": "55 shawarma"}, formulário ou texto puro
 *   → guarda a mensagem na fila e responde uma confirmação em texto (para a notificação do atalho)
 * GET    /api/inbox          Authorization: Bearer CHAVE → { items: [{ id, text, at }] }
 * DELETE /api/inbox          Authorization: Bearer CHAVE, corpo { ids: [...] } → remove o que o app já lançou
 * GET    /api/inbox?ping=1   → { configured } (sem chave)
 *
 * A fila fica no Upstash Redis (integração do Vercel). Cada chave tem a sua fila, identificada pelo
 * SHA-256 da chave; o servidor não guarda a chave em si. Os itens somem quando o app os lança
 * ou após 60 dias.
 */

import { createHash, randomUUID } from 'node:crypto';

const TTL_SECONDS = 60 * 24 * 60 * 60;
const MAX_ITEMS = 300;
const MAX_TEXT = 140;
const TOKEN_RE = /^[A-Za-z0-9_-]{24,80}$/;

interface Item {
  id: string;
  text: string;
  at: string;
}

type Cmd = (string | number)[];

function redisEnv(): { url: string; token: string } | null {
  const url = process.env['KV_REST_API_URL'] ?? process.env['UPSTASH_REDIS_REST_URL'];
  const token = process.env['KV_REST_API_TOKEN'] ?? process.env['UPSTASH_REDIS_REST_TOKEN'];
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

async function redis(cmds: Cmd[]): Promise<unknown[]> {
  const env = redisEnv();
  if (!env) throw new Error('not_configured');
  const r = await fetch(`${env.url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error(`redis ${r.status}`);
  const out = (await r.json()) as { result?: unknown; error?: string }[];
  const err = out.find((x) => x.error);
  if (err) throw new Error(err.error);
  return out.map((x) => x.result);
}

async function queueKey(token: string): Promise<string> {
  return `mf:inbox:${createHash('sha256').update(token).digest('hex')}`;
}

function tokenFrom(req: Request, url: URL): string | null {
  const auth = req.headers.get('authorization');
  const t = auth?.replace(/^Bearer\s+/i, '').trim() || url.searchParams.get('k') || '';
  return TOKEN_RE.test(t) ? t : null;
}

function text(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

/** valor da mensagem só para conferir e responder; quem interpreta tudo é o app */
function findAmount(msg: string): { value: number; raw: string } | null {
  const m = /(?:^|\s|r\$)\+?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?|\d+\.\d{1,2})(?=$|\s|[.,!?](?:\s|$))/i.exec(msg);
  if (!m) return null;
  const s = m[1];
  const v = /,\d{1,2}$/.test(s) || /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s);
  return v > 0 ? { value: v, raw: m[0] } : null;
}

const brl = (v: number) => `R$ ${v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

async function readMessage(req: Request): Promise<string> {
  const type = req.headers.get('content-type') ?? '';
  let raw: unknown = '';
  try {
    if (type.includes('application/json')) {
      const b = (await req.json()) as Record<string, unknown> | string;
      raw = typeof b === 'string' ? b : (b['texto'] ?? b['text'] ?? b['mensagem'] ?? Object.values(b)[0]);
    } else if (type.includes('form')) {
      const f = await req.formData();
      raw = f.get('texto') ?? f.get('text') ?? [...f.values()][0];
    } else {
      raw = await req.text();
    }
  } catch {
    raw = '';
  }
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}

export async function POST(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const token = tokenFrom(req, url);
  if (!token) return text('❌ Chave inválida. Copie de novo a URL em Finanças → Atalho do iPhone.', 401);
  if (!redisEnv()) return text('⚙️ O recebedor ainda não foi ativado no Vercel. Veja Finanças → Atalho do iPhone.', 503);

  const msg = await readMessage(req);
  if (url.searchParams.get('test') === '1') return text('✅ Tudo certo! O atalho está conectado ao app.');
  if (!msg) return text('✍️ Escreva o valor e o que foi. Ex.: 55 shawarma');

  const key = await queueKey(token);
  try {
    if (/^(desfazer|cancelar|apagar)$/i.test(msg)) {
      const [all] = (await redis([['HGETALL', key]])) as string[][];
      const items: Item[] = [];
      for (let i = 1; i < (all?.length ?? 0); i += 2) items.push(JSON.parse(all[i]) as Item);
      const last = items.sort((a, b) => b.at.localeCompare(a.at))[0];
      if (!last) return text('Nada para desfazer. O que já entrou no app você apaga por lá.');
      await redis([['HDEL', key, last.id]]);
      return text(`↩️ Removido: ${last.text}`);
    }

    const amount = findAmount(msg);
    if (!amount) return text(`🤔 Não achei o valor em "${msg}". Ex.: 55 shawarma`);

    const [count] = (await redis([['HLEN', key]])) as number[];
    if (count >= MAX_ITEMS) return text('📥 Muitos gastos esperando. Abra o app Finanças para lançá-los e tente de novo.', 429);

    const item: Item = { id: randomUUID(), text: msg, at: new Date().toISOString() };
    await redis([['HSET', key, item.id, JSON.stringify(item)], ['EXPIRE', key, TTL_SECONDS]]);
    const income = msg.startsWith('+') || /^(recebi|entrou|ganhei)\b/i.test(msg);
    const rest = msg.replace(amount.raw, ' ').replace(/^\+/, '').replace(/\s+/g, ' ').trim();
    return text(`✅ ${income ? 'Receita' : 'Anotado'}: ${brl(amount.value)}${rest ? ` · ${rest}` : ''}\nEntra no app quando você abrir.`);
  } catch (e) {
    console.error('inbox POST', e);
    return text('⚠️ Não consegui salvar agora. Tente de novo em instantes.', 502);
  }
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.searchParams.get('ping') === '1') return json({ configured: !!redisEnv() });
  const token = tokenFrom(req, url);
  if (!token) return json({ error: 'invalid_token' }, 401);
  if (!redisEnv()) return json({ error: 'not_configured' }, 503);
  try {
    const [all] = (await redis([['HGETALL', await queueKey(token)]])) as string[][];
    const items: Item[] = [];
    for (let i = 1; i < (all?.length ?? 0); i += 2) {
      try {
        items.push(JSON.parse(all[i]) as Item);
      } catch {
        /* item corrompido: ignora */
      }
    }
    items.sort((a, b) => a.at.localeCompare(b.at));
    return json({ items });
  } catch (e) {
    console.error('inbox GET', e);
    return json({ error: 'storage_error' }, 502);
  }
}

export async function DELETE(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const token = tokenFrom(req, url);
  if (!token) return json({ error: 'invalid_token' }, 401);
  if (!redisEnv()) return json({ error: 'not_configured' }, 503);
  let ids: string[] = [];
  try {
    const b = (await req.json()) as { ids?: unknown };
    ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string').slice(0, MAX_ITEMS) : [];
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  if (!ids.length) return json({ removed: 0 });
  try {
    const [removed] = await redis([['HDEL', await queueKey(token), ...ids]]);
    return json({ removed });
  } catch (e) {
    console.error('inbox DELETE', e);
    return json({ error: 'storage_error' }, 502);
  }
}
