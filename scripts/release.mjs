// 웹 스토어 업로드용 zip을 dist/ 에 만든다: npm run release
// 스토어용은 manifest에 개발용 key를 넣지 않는다 (CLIPNOTE_STORE=1)
import { execSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

execSync('npx wxt zip', { stdio: 'inherit', env: { ...process.env, CLIPNOTE_STORE: '1' } });

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const out = join(root, '.output');

// 웹 스토어는 원격 호스팅 코드를 거부한다. 외부 CDN 코드 주소나 외부 주소 import가 남아 있으면 zip을 만들지 않는다.
const REMOTE_CODE = [
  /https?:\/\/(cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.sh|cdn\.skypack\.dev|ga\.jspm\.io)/,
  /import\(\s*["'`]https?:\/\//,
  /importScripts\(\s*["'`]https?:\/\//,
];
const scan = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return scan(p);
    if (!/\.(m?js|html)$/.test(e.name)) return [];
    const text = readFileSync(p, 'utf8');
    return REMOTE_CODE.filter((re) => re.test(text)).map((re) => `${p.slice(out.length + 1)}: ${text.match(re)[0]}`);
  });
const found = scan(join(out, 'chrome-mv3'));
if (found.length) {
  console.error('[release] 원격 코드로 보일 수 있는 주소가 있어 중단합니다 (웹 스토어 거부 사유):');
  found.forEach((f) => console.error('  - ' + f));
  process.exit(1);
}
console.log('[release] 원격 코드 검사 통과');

const zip = readdirSync(out).find((f) => f.endsWith(`-${version}-chrome.zip`));
if (!zip) {
  console.error(`[release] .output 에 ${version} zip이 없습니다. wxt zip 이 먼저 실행돼야 합니다.`);
  process.exit(1);
}
mkdirSync(join(root, 'dist'), { recursive: true });
copyFileSync(join(out, zip), join(root, 'dist', zip));
console.log(`[release] 업로드 파일: ${join(root, 'dist', zip)}`);
