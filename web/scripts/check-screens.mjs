// 가짜 데이터 모드의 API를 브라우저 없이 점검한다: pnpm --dir web check
// Vite로 src/api/v2.check.ts를 불러와 돌린다(테스트 도구를 따로 들이지 않음).
import { createServer } from 'vite';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};
globalThis.window = { location: { search: '', href: 'http://localhost/' }, history: { replaceState() {} } };

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
try {
  const mod = await server.ssrLoadModule('/src/api/flow.check.ts');
  const failed = await mod.run();
  process.exitCode = failed ? 1 : 0;
} finally {
  await server.close();
}
