// @ts-check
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

const { createHash, randomUUID } = require('node:crypto');

const TTL_SECONDS = 60 * 24 * 60 * 60;
const MAX_ITEMS = 300;
const MAX_TEXT = 140;
const TOKEN_RE = /^[A-Za-z0-9_-]{24,80}$/;

function redisEnv() {
  const url = process.env['KV_REST_API_URL'] ?? process.env['UPSTASH_REDIS_REST_URL'];
  const token = process.env['KV_REST_API_TOKEN'] ?? process.env['UPSTASH_REDIS_REST_TOKEN'];
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

async function redis(cmds) {
  const env = redisEnv();
  if (!env) throw new Error('not_configured');
  const r = await fetch(`${env.url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error(`redis ${r.status}`);
  const out = await r.json();
  const err = out.find((x) => x.error);
  if (err) throw new Error(err.error);
  return out.map((x) => x.result);
}

function queueKey(token) {
  return `mf:inbox:${createHash('sha256').update(token).digest('hex')}`;
}

function tokenFrom(req, url) {
  const auth = req.headers.get('authorization');
  const t = auth?.replace(/^Bearer\s+/i, '').trim() || url.searchParams.get('k') || '';
  return TOKEN_RE.test(t) ? t : null;
}

function text(body, status = 200) {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

/** valor da mensagem só para conferir e responder; quem interpreta tudo é o app */
function findAmount(msg) {
  const m = /(?:^|\s|r\$)\+?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?|\d+\.\d{1,2})(?=$|\s|[.,!?](?:\s|$))/i.exec(msg);
  if (!m) return null;
  const s = m[1];
  const v = /,\d{1,2}$/.test(s) || /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s);
  return v > 0 ? { value: v, raw: m[0] } : null;
}

const brl = (v) => `R$ ${v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

async function readMessage(req) {
  const type = req.headers.get('content-type') ?? '';
  let raw = '';
  try {
    if (type.includes('application/json')) {
      const b = await req.json();
      raw = typeof b === 'string' ? b : (b['texto'] ?? b['text'] ?? b['mensagem'] ?? Object.values(b)[0]);
    } else if (type.includes('form')) {
      const f = await req.formData();
      raw = f.get('texto') ?? f.get('text') ?? [...f.values()][0];
      // texto puro enviado como formulário ("desfazer") vira o nome do campo
      if (!raw) raw = [...f.keys()][0] ?? '';
    } else {
      raw = await req.text();
    }
  } catch {
    raw = '';
  }
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}

async function POST(req) {
  const url = new URL(req.url);
  const token = tokenFrom(req, url);
  if (!token) return text('❌ Chave inválida. Copie de novo a URL em Finanças → Atalho do iPhone.', 401);
  if (!redisEnv()) return text('⚙️ O recebedor ainda não foi ativado no Vercel. Veja Finanças → Atalho do iPhone.', 503);

  const msg = await readMessage(req);
  if (url.searchParams.get('test') === '1') return text('✅ Tudo certo! O atalho está conectado ao app.');
  if (!msg) return text('✍️ Escreva o valor e o que foi. Ex.: 55 shawarma');

  const key = queueKey(token);
  try {
    if (/^(desfazer|cancelar|apagar)$/i.test(msg)) {
      const [all] = await redis([['HGETALL', key]]);
      const items = [];
      for (let i = 1; i < (all?.length ?? 0); i += 2) items.push(JSON.parse(all[i]));
      const last = items.sort((a, b) => b.at.localeCompare(a.at))[0];
      if (!last) return text('Nada para desfazer. O que já entrou no app você apaga por lá.');
      await redis([['HDEL', key, last.id]]);
      return text(`↩️ Removido: ${last.text}`);
    }

    const amount = findAmount(msg);
    if (!amount) return text(`🤔 Não achei o valor em "${msg}". Ex.: 55 shawarma`);

    const [count] = await redis([['HLEN', key]]);
    if (count >= MAX_ITEMS) return text('📥 Muitos gastos esperando. Abra o app Finanças para lançá-los e tente de novo.', 429);

    const item = { id: randomUUID(), text: msg, at: new Date().toISOString() };
    await redis([['HSET', key, item.id, JSON.stringify(item)], ['EXPIRE', key, TTL_SECONDS]]);
    const income = msg.startsWith('+') || /^(recebi|entrou|ganhei)\b/i.test(msg);
    const words = msg.replace(amount.raw, ' ').replace(/^\+/, '').replace(/\s+/g, ' ').trim().replace(/^(reais|real|contos?|pilas?)\b\s*/i, '');
    const rest = words.charAt(0).toUpperCase() + words.slice(1);
    return text(`✅ ${income ? 'Receita' : 'Anotado'}: ${brl(amount.value)}${rest ? ` · ${rest}` : ''}\nEntra no app quando você abrir.`);
  } catch (e) {
    console.error('inbox POST', e);
    return text('⚠️ Não consegui salvar agora. Tente de novo em instantes.', 502);
  }
}

async function GET(req) {
  const url = new URL(req.url);
  if (url.searchParams.get('ping') === '1') return json({ configured: !!redisEnv() });
  const token = tokenFrom(req, url);
  if (!token) return json({ error: 'invalid_token' }, 401);
  if (!redisEnv()) return json({ error: 'not_configured' }, 503);
  try {
    const [all] = await redis([['HGETALL', queueKey(token)]]);
    const items = [];
    for (let i = 1; i < (all?.length ?? 0); i += 2) {
      try {
        items.push(JSON.parse(all[i]));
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

async function DELETE(req) {
  const url = new URL(req.url);
  const token = tokenFrom(req, url);
  if (!token) return json({ error: 'invalid_token' }, 401);
  if (!redisEnv()) return json({ error: 'not_configured' }, 503);
  let ids = [];
  try {
    const b = await req.json();
    ids = Array.isArray(b.ids) ? b.ids.filter((x) => typeof x === 'string').slice(0, MAX_ITEMS) : [];
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  if (!ids.length) return json({ removed: 0 });
  try {
    const [removed] = await redis([['HDEL', queueKey(token), ...ids]]);
    return json({ removed });
  } catch (e) {
    console.error('inbox DELETE', e);
    return json({ error: 'storage_error' }, 502);
  }
}

const HANDLERS = { GET, POST, DELETE };

/** recebe uma Request (Web) e devolve uma Response — usado pelo handler e pelos testes */
async function handle(request) {
  const fn = HANDLERS[/** @type {'GET'|'POST'|'DELETE'} */ (request.method)];
  if (!fn) return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, POST, DELETE' } });
  try {
    return await fn(request);
  } catch (e) {
    console.error('inbox', e);
    return text('⚠️ Erro inesperado no recebedor.', 500);
  }
}

/**
 * Função do Vercel na assinatura clássica do Node (req, res), compatível com qualquer versão.
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 */
module.exports = async function handler(req, res) {
  const method = req.method ?? 'GET';
  const chunks = [];
  for await (const c of req) chunks.push(c);
  /** @type {Buffer | undefined} */
  let body = chunks.length ? Buffer.concat(chunks) : undefined;
  // no Vercel o corpo pode já ter sido lido (ex.: envio "chunked") e estar em req.body
  if (!body && method !== 'GET' && method !== 'HEAD') {
    try {
      const b = /** @type {any} */ (req).body;
      if (b != null && b !== '') body = Buffer.isBuffer(b) ? b : Buffer.from(typeof b === 'string' ? b : JSON.stringify(b));
    } catch {
      /* sem corpo */
    }
  }
  const proto = String(req.headers['x-forwarded-proto'] ?? 'https');
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost');
  const headers = new Headers();
  const skip = new Set(['host', 'connection', 'keep-alive', 'transfer-encoding', 'content-length', 'expect', 'upgrade']);
  for (const [k, v] of Object.entries(req.headers)) if (v != null && !skip.has(k)) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
  const request = new Request(`${proto}://${host}${req.url ?? '/'}`, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' || !body ? undefined : new Uint8Array(body),
  });
  const response = await handle(request);
  res.statusCode = response.status;
  response.headers.forEach((v, k) => res.setHeader(k, v));
  res.end(Buffer.from(await response.arrayBuffer()));
};
module.exports.handle = handle;
