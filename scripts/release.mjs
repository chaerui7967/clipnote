// 웹 스토어 업로드용 zip을 dist/ 에 만든다: npm run release
// 스토어용은 manifest에 개발용 key를 넣지 않는다 (CLIPNOTE_STORE=1)
import { execSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

execSync('npx wxt zip', { stdio: 'inherit', env: { ...process.env, CLIPNOTE_STORE: '1' } });

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const out = join(root, '.output');
const zip = readdirSync(out).find((f) => f.endsWith(`-${version}-chrome.zip`));
if (!zip) {
  console.error(`[release] .output 에 ${version} zip이 없습니다. wxt zip 이 먼저 실행돼야 합니다.`);
  process.exit(1);
}
mkdirSync(join(root, 'dist'), { recursive: true });
copyFileSync(join(out, zip), join(root, 'dist', zip));
console.log(`[release] 업로드 파일: ${join(root, 'dist', zip)}`);
