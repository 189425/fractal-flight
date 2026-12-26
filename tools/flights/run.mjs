// npm run flights                        plan every showcase flight again
// npm run flights -- Magma menger        only these
// npm run flights -- search Magma 7      look for other focus points, with random seed 7
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const { module } = await runnerImport(fileURLToPath(new URL('./main.ts', import.meta.url)));
const [first, ...rest] = process.argv.slice(2);
if (first === 'search') module.search(rest[0], Number(rest[1] ?? 1));
else {
  const file = new URL('../../src/showcase/flights.json', import.meta.url);
  writeFileSync(file, module.regenerate(first ? [first, ...rest] : [], readFileSync(file, 'utf8')));
}
