// Lucide 아이콘을 정적 목업용 SVG 문자열로 꺼낸다.
// node mockups/_kit/icons.mjs calendar-clock car ... > 결과(JSON: 이름 → svg)
import { readFileSync } from 'node:fs';
const dir = new URL('../../web/node_modules/lucide-react/dist/esm/icons/', import.meta.url);
const out = {};
for (const name of process.argv.slice(2)) {
  const src = readFileSync(new URL(`${name}.mjs`, dir), 'utf8');
  const m = src.match(/const __iconData = (\{[\s\S]*?\n\});/);
  const nodes = Function(`return ${m[1]}`)().node;
  const inner = nodes.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([k]) => k !== 'key').map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('');
  out[name] = `<svg class="ic" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}
console.log(JSON.stringify(out, null, 1));
