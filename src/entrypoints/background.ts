import type { ContentMsg, Msg } from '@/core/messages';
import { broadcast } from '@/core/messages';
import { markInterrupted } from '@/core/db';
import { compareVersion, friendlyHostError, HOST_NAME, type HostRequest, type HostResult, MIN_HOST_VERSION } from '@/core/host';
import { loadKeys, loadSettings } from '@/core/settings';
import type { Session, SessionState } from '@/core/types';

const OFFSCREEN_URL = 'offscreen.html';
const SESSION_KEY = 'session';

export default defineBackground(() => {
  // 아이콘을 누르면 팝업 없이 바로 시작한다. 팝업은 사이드 패널이 열리면 닫혀서 시작 요청이 사라질 수 있었다.
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});

  // 처음 설치하면 사용법 페이지를 연다 (업데이트 때는 열지 않음)
  chrome.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === chrome.runtime.OnInstalledReason.INSTALL) {
      void chrome.tabs.create({ url: chrome.runtime.getURL('/welcome.html?installed') });
    }
  });

  // 확장이 다시 켜졌을 때: 진행 중인 녹화가 없으면 끊긴 기록을 정리한다
  void (async () => {
    const s = await getSession();
    const recOn = s.state === 'recording' || s.state === 'paused' || s.state === 'finalizing';
    if (!recOn && (s.state === 'arming' || s.state === 'selecting')) await setSession({ state: 'idle' });
    const n = await markInterrupted(recOn ? s.recordingId : undefined).catch(() => 0);
    if (n) log(`중간에 끊긴 녹화 ${n}개를 '오류'로 정리했습니다.`);
  })();

  chrome.action.onClicked.addListener((tab) => {
    if (tab.id === undefined) return;
    // 사이드 패널은 사용자 클릭 처리 안에서 다른 await보다 먼저 열어야 한다
    chrome.sidePanel.open({ tabId: tab.id }).catch((e: Error) => log(`사이드 패널 열기 실패: ${e.message}`));
    void startFromUser(tab.id, '아이콘 클릭');
  });

  chrome.commands.onCommand.addListener((cmd, tab) => {
    if (cmd !== 'start-select' || tab?.id === undefined) return;
    chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
    void startFromUser(tab.id, '단축키');
  });

  chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
    const msg = raw as Msg;
    if (msg.target !== 'bg' && msg.target !== 'broadcast') return false;
    handle(msg, sender)
      .then((r) => sendResponse(r ?? { ok: true }))
      .catch((e: Error) => sendResponse({ ok: false, error: e.message }));
    return true;
  });

  // 다른 페이지로 이동하면(주소가 바뀌면) 멈춘다. status만 'loading'인 경우(페이지 안 갱신)는 무시한다.
  chrome.tabs.onUpdated.addListener(async (tabId, info) => {
    if (!info.url) return;
    const s = await getSession();
    if (s.tabId !== tabId || s.state === 'idle') return;
    log(`탭 주소 변경 감지: ${info.url}`);
    if (s.state === 'recording' || s.state === 'paused') {
      await control('stop');
      notifyError('TAB_NAVIGATED', '페이지가 바뀌어 녹화를 멈추고 저장했습니다.');
    } else if (s.state === 'selecting' || s.state === 'arming') {
      await release();
      notifyError('TAB_NAVIGATED', '영역을 고르는 중에 페이지가 바뀌어 취소했습니다.');
    }
  });

  chrome.tabs.onRemoved.addListener(async (tabId) => {
    const s = await getSession();
    if (s.tabId !== tabId) return;
    if (s.state === 'recording' || s.state === 'paused') await control('stop');
    else if (s.state === 'selecting' || s.state === 'arming') await release();
  });
});

/** 아이콘·단축키로 시작. 녹화 중이면 사이드 패널만 연다. */
async function startFromUser(tabId: number, via: string): Promise<void> {
  log(`시작 요청 (${via}), 탭 ${tabId}`);
  const s = await getSession();
  if (s.state === 'recording' || s.state === 'paused' || s.state === 'finalizing') {
    log(`이미 ${s.state} 상태라 사이드 패널만 엽니다.`);
    return;
  }
  await arm(tabId).catch(() => {}); // 오류는 arm 안에서 알린다
}

/** 진단 로그: 사이드 패널 아래 '진단 로그'에서 볼 수 있다 (최근 40개) */
function log(line: string): void {
  console.log('[Clipnote]', line);
  const entry = `${new Date().toLocaleTimeString('ko-KR')} ${line}`;
  void chrome.storage.session.get('debugLog').then(({ debugLog }) => {
    const list = Array.isArray(debugLog) ? (debugLog as string[]) : [];
    return chrome.storage.session.set({ debugLog: [...list, entry].slice(-40) });
  });
}

// ---------- Clipnote Host (Native Messaging) ----------
// 연결은 배경 스크립트 하나가 들고, 다른 페이지는 HOST_REQUEST 메시지로 부탁한다.
// 포트가 열려 있는 동안 서비스 워커는 꺼지지 않는다.

let hostPort: chrome.runtime.Port | null = null;
let hostNextId = 1;
const hostPending = new Map<number, { resolve: (r: HostResult) => void; timer: ReturnType<typeof setTimeout> }>();

function connectHost(): chrome.runtime.Port {
  if (hostPort) return hostPort;
  const port = chrome.runtime.connectNative(HOST_NAME);
  port.onMessage.addListener((m: { id?: number; event?: string; message?: string } & Record<string, unknown>) => {
    if (m.event) {
      log(`[Host] ${m.message ?? m.event}`);
      broadcast({ target: 'broadcast', type: 'HOST_EVENT', message: String(m.message ?? m.event) });
      return;
    }
    const p = m.id !== undefined ? hostPending.get(m.id) : undefined;
    if (!p) return;
    clearTimeout(p.timer);
    hostPending.delete(m.id!);
    p.resolve(m.ok ? (m as unknown as HostResult) : { ok: false, error: String(m.error ?? '알 수 없는 오류') });
  });
  port.onDisconnect.addListener(() => {
    const raw = chrome.runtime.lastError?.message ?? 'Host 연결이 끊어졌습니다.';
    const error = friendlyHostError(raw);
    log(`[Host] 연결 끊김: ${raw}`);
    for (const [, p] of hostPending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, error });
    }
    hostPending.clear();
    if (hostPort === port) hostPort = null;
    // 다음 연결 때 다시 버전 확인 (Host를 새로 설치·업데이트했을 수 있음)
    if (!/업데이트/.test(raw)) hostChecked = null;
  });
  hostPort = port;
  return port;
}

/**
 * Host 자동 업데이트: 연결 후 처음 요청할 때 버전을 확인하고, 이 확장이 필요로 하는 버전보다 낮으면
 * Host가 GitHub에서 새 파일을 받아 스스로 바꾸게 한다. 사용자는 아무것도 하지 않아도 된다.
 */
let hostChecked: Promise<void> | null = null;
/** 자동 업데이트는 서비스 워커가 살아 있는 동안 한 번만 시도한다 (실패하거나 새 버전이 아직 없을 때 반복 방지) */
let hostUpdateTried = false;

async function ensureHostFresh(): Promise<void> {
  const hello = await rawHostRequest({ type: 'hello', protocol: 1 }, 20_000);
  if (!hello.ok) return; // 연결 오류는 원래 요청에서 그대로 알린다
  const ver = String(hello.hostVersion ?? '0');
  if (compareVersion(ver, MIN_HOST_VERSION) >= 0 || hostUpdateTried) return;
  hostUpdateTried = true;
  log(`[Host] v${ver} → v${MIN_HOST_VERSION} 이상 필요: 자동 업데이트`);
  broadcast({ target: 'broadcast', type: 'HOST_EVENT', message: 'Clipnote Host를 새 버전으로 업데이트하는 중…' });
  const r = await rawHostRequest({ type: 'update', ref: 'master' }, 10 * 60_000);
  if (!r.ok) {
    log(`[Host] 자동 업데이트 실패: ${r.error}`);
    broadcast({ target: 'broadcast', type: 'HOST_EVENT', message: `Host 자동 업데이트 실패: ${r.error}` });
    return;
  }
  // Host가 스스로 종료하므로 잠깐 기다렸다가 새로 연결한다
  await new Promise((res) => setTimeout(res, 1500));
  hostPort?.disconnect();
  hostPort = null;
  log('[Host] 업데이트 완료, 새 버전으로 다시 연결합니다.');
}

async function hostRequest(payload: HostRequest, timeoutMs: number): Promise<HostResult> {
  hostChecked ??= ensureHostFresh().catch(() => {});
  await hostChecked;
  return rawHostRequest(payload, timeoutMs);
}

function rawHostRequest(payload: HostRequest, timeoutMs: number): Promise<HostResult> {
  return new Promise((resolve) => {
    let port: chrome.runtime.Port;
    try {
      port = connectHost();
    } catch (e) {
      resolve({ ok: false, error: friendlyHostError((e as Error).message) });
      return;
    }
    const id = hostNextId++;
    const timer = setTimeout(() => {
      hostPending.delete(id);
      if (payload.type === 'summarize') port.postMessage({ id: hostNextId++, type: 'cancel', target: String(id) });
      resolve({ ok: false, error: `Host 응답이 ${Math.round(timeoutMs / 1000)}초 안에 오지 않았습니다.` });
    }, timeoutMs);
    hostPending.set(id, { resolve, timer });
    try {
      port.postMessage({ id, ...payload });
    } catch (e) {
      clearTimeout(timer);
      hostPending.delete(id);
      resolve({ ok: false, error: friendlyHostError((e as Error).message) });
    }
  });
}

// ---------- 세션 상태 (서비스 워커가 다시 시작돼도 이어지도록 storage.session에 둔다) ----------

async function getSession(): Promise<Session> {
  return ((await chrome.storage.session.get(SESSION_KEY))[SESSION_KEY] as Session | undefined) ?? { state: 'idle' };
}

async function setSession(patch: Partial<Session> & { state: SessionState }): Promise<Session> {
  const next = patch.state === 'idle' ? { state: 'idle' as const } : { ...(await getSession()), ...patch };
  await chrome.storage.session.set({ [SESSION_KEY]: next });
  broadcast({ target: 'broadcast', type: 'SESSION_STATE', state: next.state, recordingId: next.recordingId });
  await updateBadge(next.state);
  return next;
}

async function updateBadge(state: SessionState): Promise<void> {
  const rec = state === 'recording' || state === 'paused';
  await chrome.action.setBadgeText({ text: rec ? (state === 'paused' ? 'II' : 'REC') : state === 'finalizing' ? '…' : '' });
  await chrome.action.setBadgeBackgroundColor({ color: state === 'paused' ? '#f59f00' : '#e03131' });
}

/** 오류를 방송하고, 나중에 열린 사이드 패널도 볼 수 있게 잠깐 저장해 둔다 */
function notifyError(code: string, message: string): void {
  console.error('[Clipnote]', code, message);
  broadcast({ target: 'broadcast', type: 'SESSION_ERROR', code, message });
  void chrome.storage.session.set({ lastError: { code, message, at: Date.now() } });
}

/** 크롬 오류 문구를 사용자가 이해할 수 있는 말로 바꾼다 */
function friendly(raw: string): string {
  if (/Cannot access|cannot be scripted|chrome:\/\/|chrome-extension:\/\/|webstore|Cannot capture a tab|Chrome pages cannot be captured/i.test(raw)) {
    return `이 페이지에서는 녹화할 수 없습니다 (크롬 내부 페이지, 웹 스토어 등). [${raw}]`;
  }
  if (/not been invoked|activeTab|permission/i.test(raw)) {
    return `녹화 권한을 받지 못했습니다. 녹화할 탭에서 Clipnote 아이콘을 다시 눌러 주세요. [${raw}]`;
  }
  if (/active stream|already being captured/i.test(raw)) {
    return `이 탭은 이미 다른 곳에서 캡처 중입니다. [${raw}]`;
  }
  if (/Permission denied|NotAllowedError/i.test(raw)) return `탭 캡처가 거부되었습니다. [${raw}]`;
  return `녹화를 시작하지 못했습니다: ${raw}`;
}

async function toTab(msg: ContentMsg): Promise<void> {
  const s = await getSession();
  if (s.tabId === undefined) return;
  await chrome.tabs.sendMessage(s.tabId, msg).catch(() => {});
}

// ---------- offscreen ----------

async function ensureOffscreen(): Promise<void> {
  const url = chrome.runtime.getURL(OFFSCREEN_URL);
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url],
  });
  if (contexts.length) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: [chrome.offscreen.Reason.USER_MEDIA],
    justification: '선택한 탭 영역을 녹화하고 탭 오디오를 받아 적기 위해 사용합니다.',
  });
}

async function closeOffscreen(): Promise<void> {
  try {
    await chrome.offscreen.closeDocument();
  } catch {
    /* 이미 닫힘 */
  }
}

/** offscreen 문서가 막 만들어져 리스너가 아직 없을 수 있으므로 잠깐 다시 시도한다 */
async function toOffscreen<T = { ok: boolean; error?: string }>(msg: Extract<Msg, { target: 'offscreen' }>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      const r = (await chrome.runtime.sendMessage(msg)) as T | undefined;
      if (r !== undefined) return r;
      throw new Error('offscreen 문서가 응답하지 않습니다.');
    } catch (e) {
      if (i >= 20) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

// ---------- 흐름 ----------

/**
 * 사용자가 확장을 호출한 직후 실행된다. tabCapture 스트림 ID는 이 순간에만 받을 수 있고 몇 초 안에 써야 하므로
 * 선택 UI를 띄우기 전에 스트림부터 연다. 선택을 취소하면 바로 닫는다.
 */
async function arm(tabId: number): Promise<void> {
  let s = await getSession();
  if (s.state === 'arming' || s.state === 'selecting') {
    // 이전 시도가 중간에 끊겨 상태만 남은 경우: 정리하고 새로 시작한다
    log(`이전 상태(${s.state})를 정리하고 다시 시작합니다.`);
    await release();
    s = await getSession();
  }
  if (s.state !== 'idle') {
    const message = '이미 녹화 중이거나 처리 중입니다. 끝난 뒤 다시 시도해 주세요.';
    notifyError('ARM_FAILED', message);
    throw new Error(message);
  }
  await setSession({ state: 'arming', tabId });
  await chrome.storage.session.remove('lastError');
  let step = '탭 캡처 권한 받기';
  try {
    log(`단계: ${step}`);
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    step = '녹화 준비 (offscreen)';
    log(`단계: ${step}`);
    await ensureOffscreen();
    step = '탭 화면·소리 열기';
    log(`단계: ${step}`);
    const r = await toOffscreen({ target: 'offscreen', type: 'OFF_ACQUIRE', streamId });
    if (!r.ok) throw new Error(r.error ?? '탭 캡처를 시작하지 못했습니다.');
    step = '선택 화면 띄우기';
    log(`단계: ${step}`);
    await chrome.scripting.executeScript({ target: { tabId }, files: ['/selector.js'] });
    await chrome.tabs.sendMessage(tabId, { type: 'SELECT_START' } satisfies ContentMsg);
    await setSession({ state: 'selecting', tabId });
    log('영역 선택 화면을 띄웠습니다.');
  } catch (e) {
    const message = `${friendly((e as Error).message ?? String(e))} (단계: ${step})`;
    log(`실패: ${message}`);
    await release();
    notifyError('ARM_FAILED', message);
    throw new Error(message);
  }
}

async function hasOffscreen(): Promise<boolean> {
  const contexts = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] });
  return contexts.length > 0;
}

async function release(): Promise<void> {
  if (await hasOffscreen()) await toOffscreen({ target: 'offscreen', type: 'OFF_RELEASE' }).catch(() => {});
  await toTab({ type: 'TEARDOWN' });
  await closeOffscreen();
  await setSession({ state: 'idle' });
}

async function control(action: 'pause' | 'resume' | 'stop'): Promise<void> {
  const s = await getSession();
  if (s.state !== 'recording' && s.state !== 'paused') return;
  await toOffscreen({ target: 'offscreen', type: 'OFF_CONTROL', action });
  if (action === 'stop') {
    await toTab({ type: 'TEARDOWN' });
    await setSession({ state: 'finalizing' });
  } else {
    await setSession({ state: action === 'pause' ? 'paused' : 'recording' });
  }
}

async function handle(msg: Msg, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (msg.type) {
    case 'SESSION_ARM':
      await startFromUser(msg.tabId, '사이드 패널');
      return { ok: true };

    case 'GET_SESSION':
      return getSession();

    case 'HOST_REQUEST':
      return hostRequest(msg.payload, msg.timeoutMs);

    case 'HOST_RECONNECT':
      hostPort?.disconnect();
      hostPort = null;
      hostChecked = null;
      return { ok: true };

    case 'SELECT_CANCEL':
      log('사용자가 선택을 취소했습니다.');
      await release();
      return { ok: true };

    case 'SELECT_CONFIRM': {
      const s = await getSession();
      const tabId = sender.tab?.id;
      if (s.state !== 'selecting' || tabId === undefined || tabId !== s.tabId) {
        log(`녹화 시작 거절: 상태 ${s.state}, 탭 ${tabId}/${s.tabId}`);
        return { ok: false, error: '선택 상태가 아닙니다. 아이콘을 다시 눌러 주세요.' };
      }
      const r = msg.rect;
      log(`녹화 시작 요청: ${msg.mode === 'element' ? '영상 요소' : '직접 지정'} ${Math.round(r.width)}×${Math.round(r.height)} (화면 ${r.viewportWidth}×${r.viewportHeight})`);
      const tab = await chrome.tabs.get(tabId);
      const recordingId = crypto.randomUUID();
      let res: { ok: boolean; error?: string };
      try {
        res = await toOffscreen({
          target: 'offscreen',
          type: 'OFF_START',
          recordingId,
          rect: msg.rect,
          options: msg.options,
          meta: { title: tab.title ?? '제목 없음', url: tab.url ?? '' },
          settings: await loadSettings(),
          keys: await loadKeys(),
        });
      } catch (e) {
        res = { ok: false, error: (e as Error).message };
      }
      if (!res.ok) {
        const message = `녹화를 시작하지 못했습니다: ${res.error ?? '알 수 없는 오류'}`;
        log(`실패: ${message}`);
        await release();
        notifyError('START_FAILED', message);
        return { ok: false, error: message };
      }
      await setSession({ state: 'recording', recordingId, startedAt: Date.now() });
      await toTab({ type: 'REC_STARTED' });
      log('녹화를 시작했습니다.');
      return { ok: true };
    }

    case 'REC_CONTROL':
      await control(msg.action);
      return { ok: true };

    // offscreen 방송 중 배경이 반응해야 하는 것들
    case 'REC_TICK':
      await toTab({ type: 'REC_TICK', elapsedMs: msg.elapsedMs, sizeBytes: msg.sizeBytes, audioLevel: msg.audioLevel, paused: msg.paused });
      return;

    case 'WARN':
      log(`경고: ${msg.message}`);
      await toTab({ type: 'WARN', message: msg.message });
      return;

    case 'LOG':
      log(msg.line);
      return;

    case 'SESSION_DONE':
      log('정리가 끝났습니다.');
      await closeOffscreen();
      await setSession({ state: 'idle' });
      return;

    case 'SESSION_ERROR': {
      log(`오류(${msg.code}): ${msg.message}`);
      const s = await getSession();
      if (msg.code === 'CAPTURE_ENDED' && (s.state === 'recording' || s.state === 'paused')) {
        await toTab({ type: 'TEARDOWN' });
        await setSession({ state: 'finalizing' });
      } else if (msg.code === 'FATAL') {
        await toTab({ type: 'TEARDOWN' });
        await closeOffscreen();
        await setSession({ state: 'idle' });
      }
      return;
    }

    default:
      return;
  }
}
