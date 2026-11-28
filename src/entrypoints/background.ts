import type { ContentMsg, Msg } from '@/core/messages';
import { broadcast } from '@/core/messages';
import type { Session, SessionState } from '@/core/types';

const OFFSCREEN_URL = 'offscreen.html';
const SESSION_KEY = 'session';

export default defineBackground(() => {
  // 사이드 패널은 팝업 버튼으로 여므로, 아이콘 클릭은 팝업을 띄운다
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});

  chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
    const msg = raw as Msg;
    if (msg.target !== 'bg' && msg.target !== 'broadcast') return false;
    handle(msg, sender)
      .then((r) => sendResponse(r ?? { ok: true }))
      .catch((e: Error) => sendResponse({ ok: false, error: e.message }));
    return true;
  });

  chrome.commands.onCommand.addListener(async (cmd, tab) => {
    if (cmd !== 'start-select' || !tab?.id) return;
    try {
      await chrome.sidePanel.open({ tabId: tab.id });
    } catch {
      /* 사이드 패널은 선택 사항 */
    }
    await arm(tab.id).catch((e: Error) => notifyError('ARM_FAILED', e.message));
  });

  chrome.tabs.onUpdated.addListener(async (tabId, info) => {
    const s = await getSession();
    if (s.tabId !== tabId || info.status !== 'loading') return;
    if (s.state === 'recording' || s.state === 'paused') {
      await control('stop');
      notifyError('TAB_NAVIGATED', '페이지가 바뀌어 녹화를 멈추고 저장했습니다.');
    } else if (s.state === 'selecting' || s.state === 'arming') {
      await release();
    }
  });

  chrome.tabs.onRemoved.addListener(async (tabId) => {
    const s = await getSession();
    if (s.tabId !== tabId) return;
    if (s.state === 'recording' || s.state === 'paused') await control('stop');
    else if (s.state === 'selecting' || s.state === 'arming') await release();
  });
});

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

function notifyError(code: string, message: string): void {
  broadcast({ target: 'broadcast', type: 'SESSION_ERROR', code, message });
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

async function toOffscreen<T = { ok: boolean; error?: string }>(msg: Extract<Msg, { target: 'offscreen' }>): Promise<T> {
  return chrome.runtime.sendMessage(msg) as Promise<T>;
}

// ---------- 흐름 ----------

/**
 * 사용자가 확장을 호출한 직후 실행된다. tabCapture 스트림 ID는 이 순간에만 받을 수 있고 몇 초 안에 써야 하므로
 * 선택 UI를 띄우기 전에 스트림부터 연다. 선택을 취소하면 바로 닫는다.
 */
async function arm(tabId: number): Promise<void> {
  const s = await getSession();
  if (s.state !== 'idle') {
    if (s.state === 'selecting' && s.tabId === tabId) return;
    throw new Error('이미 녹화 중이거나 처리 중입니다.');
  }
  await setSession({ state: 'arming', tabId });
  try {
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    await ensureOffscreen();
    const r = await toOffscreen({ target: 'offscreen', type: 'OFF_ACQUIRE', streamId });
    if (!r.ok) throw new Error(r.error ?? '탭 캡처를 시작하지 못했습니다.');
    await chrome.scripting.executeScript({ target: { tabId }, files: ['/selector.js'] });
    await chrome.tabs.sendMessage(tabId, { type: 'SELECT_START' } satisfies ContentMsg);
    await setSession({ state: 'selecting', tabId });
  } catch (e) {
    await release();
    throw e;
  }
}

async function release(): Promise<void> {
  await toOffscreen({ target: 'offscreen', type: 'OFF_RELEASE' }).catch(() => {});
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
      await arm(msg.tabId);
      return { ok: true };

    case 'GET_SESSION':
      return getSession();

    case 'SELECT_CANCEL':
      await release();
      return { ok: true };

    case 'SELECT_CONFIRM': {
      const s = await getSession();
      const tabId = sender.tab?.id;
      if (s.state !== 'selecting' || tabId === undefined || tabId !== s.tabId) return { ok: false, error: '선택 상태가 아닙니다.' };
      const tab = await chrome.tabs.get(tabId);
      const recordingId = crypto.randomUUID();
      const r = await toOffscreen({
        target: 'offscreen',
        type: 'OFF_START',
        recordingId,
        rect: msg.rect,
        options: msg.options,
        meta: { title: tab.title ?? '제목 없음', url: tab.url ?? '' },
      });
      if (!r.ok) {
        await release();
        return r;
      }
      await setSession({ state: 'recording', recordingId, startedAt: Date.now() });
      await toTab({ type: 'REC_STARTED' });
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
      await toTab({ type: 'WARN', message: msg.message });
      return;

    case 'SESSION_DONE':
      await closeOffscreen();
      await setSession({ state: 'idle' });
      return;

    case 'SESSION_ERROR': {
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
