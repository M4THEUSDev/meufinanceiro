// Carimba a compilação para o app saber qual versão está rodando (e se há uma mais nova publicada):
//  - src/app/core/build-info.ts  → compilado dentro do app
//  - public/build.json           → publicado junto com o site e conferido pelo app em "Buscar atualização"
// Roda sozinho antes de "npm run build" (script prebuild). Na hora de desenvolver, valem os arquivos padrão ("dev").
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const git = () => {
  try { return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; }
};

const builtAt = new Date().toISOString();
const commit = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) || git();
const info = { id: commit || builtAt.replace(/\D/g, '').slice(0, 12), builtAt };

writeFileSync(
  new URL('../src/app/core/build-info.ts', import.meta.url),
  `// Gerado por scripts/build-info.mjs a cada "npm run build". No desenvolvimento vale este valor padrão.\nexport const BUILD_INFO = ${JSON.stringify(info)} as const;\n`,
);
writeFileSync(new URL('../public/build.json', import.meta.url), `${JSON.stringify(info)}\n`);
console.log(`build-info: ${info.id} · ${info.builtAt}`);
