import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  manifest: {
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
