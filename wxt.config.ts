import { readFileSync } from 'node:fs';
import { defineConfig } from 'wxt';

// 개발용 고정 키: 어느 폴더·PC에서 불러와도 확장 ID가 같게 한다 (Host 등록을 PC마다 한 번만 하도록).
// 스토어는 key 칸이 있으면 업로드를 거부하므로 스토어용 zip(npm run release)에서는 뺀다.
const DEV = JSON.parse(readFileSync(new URL('./scripts/dev-key.json', import.meta.url), 'utf8')) as { key: string; id: string };
const forStore = process.env.CLIPNOTE_STORE === '1';

/**
 * 웹 스토어는 패키지 안에 외부 CDN 코드 주소가 있으면 "원격 호스팅 코드"로 거부한다.
 * Whisper 라이브러리(transformers.js)에는 실행 파일을 jsdelivr CDN에서 받는 기본값이 들어 있다.
 * 우리는 확장 안의 파일을 쓰도록 덮어쓰지만, 주소 문자열 자체가 남아 있으면 거부되므로 빌드할 때 지운다.
 */
const CDN_RE = /https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@\$\{[^}]*\}\/dist\//g;
function stripRemoteCode() {
  const strip = (code: string) => (CDN_RE.test(code) ? code.replace(CDN_RE, '/assets/') : null);
  return {
    name: 'clipnote-strip-remote-code',
    transform(code: string, id: string) {
      if (!id.includes('@huggingface') && !id.includes('onnxruntime')) return null;
      CDN_RE.lastIndex = 0;
      const out = strip(code);
      return out ? { code: out, map: null } : null;
    },
    renderChunk(code: string) {
      CDN_RE.lastIndex = 0;
      const out = strip(code);
      return out ? { code: out, map: null } : null;
    },
  };
}

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [stripRemoteCode()],
    // Whisper는 웹 워커로 따로 빌드되므로 워커에도 같은 처리를 건다
    worker: { plugins: () => [stripRemoteCode()] },
  }),
  manifest: {
    ...(forStore ? {} : { key: DEV.key }),
    name: 'Clipnote - 영상 녹화·받아쓰기·요약',
    short_name: 'Clipnote',
    description: '웹페이지 속 영상 영역만 골라 녹화하고, 음성을 받아 적어 요약 노트로 정리합니다. 무료 로컬 받아쓰기 지원.',
    icons: { 16: 'icon/16.png', 32: 'icon/32.png', 48: 'icon/48.png', 128: 'icon/128.png' },
    minimum_chrome_version: '116',
    permissions: [
      'tabCapture',
      'offscreen',
      'activeTab',
      'scripting',
      'storage',
      'unlimitedStorage',
      'downloads',
      'sidePanel',
      'nativeMessaging', // Clipnote Host (설치한 경우만 사용)
    ],
    optional_host_permissions: ['https://api.openai.com/*', 'https://api.anthropic.com/*'],
    action: {
      default_title: 'Clipnote: 영상 영역 녹화 시작',
      default_icon: { 16: 'icon/16.png', 32: 'icon/32.png', 48: 'icon/48.png' },
    },
    // 브라우저 로컬 Whisper는 WebAssembly로 돈다. 외부 스크립트는 여전히 막혀 있다.
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
    side_panel: { default_path: 'sidepanel.html' },
    commands: {
      'start-select': {
        suggested_key: { default: 'Alt+Shift+C' },
        description: '영상 영역 선택해서 녹화',
      },
    },
  },
});
