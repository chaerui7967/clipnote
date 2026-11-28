import type { ContentMsg, Msg } from '@/core/messages';
import type { CropRect, Language, SelectMode } from '@/core/types';

/**
 * 페이지에 주입되는 선택 UI + 녹화 HUD.
 * 페이지 CSS·스크립트와 섞이지 않도록 닫힌 Shadow DOM 안에 그린다.
 * 탭 캡처는 화면에 보이는 모든 것을 찍으므로, 녹화 중 테두리와 HUD는 선택 영역 바깥에 둔다.
 */
export default defineUnlistedScript(() => {
  // 같은 확장 버전이 이미 띄운 UI가 있으면 그대로 쓴다 (리스너가 살아 있음).
  // 확장을 새로고침하기 전의 낡은 UI가 남아 있으면 지우고 새로 만든다 (낡은 쪽은 메시지를 못 받음).
  const w = window as unknown as { __clipnote?: { id: string; dispose: () => void } };
  const alive = (() => {
    try {
      return !!chrome.runtime?.id;
    } catch {
      return false;
    }
  })();
  if (!alive) return;
  if (w.__clipnote?.id === BUILD_ID) return;
  w.__clipnote?.dispose();
  const sel = new Selector();
  w.__clipnote = { id: BUILD_ID, dispose: () => sel.dispose() };
});

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; font-family: "Noto Sans KR", system-ui, -apple-system, sans-serif; }
.layer { position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; }
.layer.selecting { pointer-events: auto; cursor: crosshair; }
.mask { position: fixed; inset: 0; background: rgba(10,14,20,.5); }
.hl { position: fixed; border: 2px solid #4dabf7; border-radius: 4px; box-shadow: 0 0 0 99999px rgba(10,14,20,.5); display: none; }
.hl.solid { border-color: #fff; }
.tag { position: absolute; left: -2px; top: -24px; background: #4dabf7; color: #04111f; font: 700 11px/1 system-ui; padding: 5px 8px; border-radius: 4px; white-space: nowrap; }
.hl.solid .tag { background: #fff; }
.guide { position: fixed; left: 50%; top: 16px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; background: rgba(15,20,28,.92); color: #fff; padding: 6px 6px 6px 16px; border-radius: 999px; font-size: 13px; white-space: nowrap; cursor: default; max-width: calc(100vw - 16px); }
.guide span { overflow: hidden; text-overflow: ellipsis; }
.guide button { border: 0; background: rgba(255,255,255,.16); color: #fff; border-radius: 999px; padding: 4px 12px; font-size: 12px; }
.guide button:hover { background: #e03131; }
.bar { position: fixed; display: flex; flex-wrap: wrap; align-items: center; gap: 10px; background: #fff; color: #1d2228; border: 1px solid #d5d9df; border-radius: 10px; padding: 8px 10px; box-shadow: 0 10px 30px rgba(20,30,50,.25); font-size: 12px; pointer-events: auto; cursor: default; max-width: calc(100vw - 16px); }
.bar label { display: flex; align-items: center; gap: 5px; }
.bar select { font-size: 12px; border: 1px solid #d5d9df; border-radius: 6px; padding: 3px 6px; background: #f4f5f7; color: inherit; }
.size { color: #646d78; font-family: ui-monospace, monospace; }
button { font: inherit; cursor: pointer; }
.ghost { background: transparent; border: 1px solid #d5d9df; border-radius: 6px; padding: 5px 10px; color: inherit; }
.rec { background: #e03131; color: #fff; border: 0; border-radius: 6px; padding: 6px 12px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
.rec::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: #fff; }
.frame { position: fixed; border: 3px dashed #e03131; border-radius: 6px; display: none; }
.hud { position: fixed; display: none; align-items: center; gap: 10px; background: rgba(15,20,28,.92); color: #fff; padding: 6px 8px 6px 12px; border-radius: 999px; font-size: 12px; box-shadow: 0 10px 30px rgba(0,0,0,.3); pointer-events: auto; }
.hud .dot { width: 9px; height: 9px; border-radius: 50%; background: #ff6b6b; animation: blink 1s infinite; }
.hud.paused .dot { animation: none; background: #ffd43b; }
.hud .time { font: 600 13px ui-monospace, monospace; min-width: 52px; }
.hud .mb { color: #adb5bd; font-family: ui-monospace, monospace; }
.hud button { border: 0; background: rgba(255,255,255,.14); color: #fff; border-radius: 999px; padding: 4px 10px; }
.hud button:hover { background: rgba(255,255,255,.24); }
.hud .stop { background: #e03131; }
.meter { display: flex; align-items: flex-end; gap: 2px; height: 14px; }
.meter i { width: 3px; background: #69db7c; border-radius: 1px; height: 20%; }
.warn { position: fixed; display: none; max-width: 360px; background: #fff4e6; color: #862e00; border: 1px solid #ffc078; border-radius: 8px; padding: 8px 10px; font-size: 12px; pointer-events: auto; }
@keyframes blink { 50% { opacity: .25; } }
@media (prefers-color-scheme: dark) {
  .bar { background: #1d2025; color: #e6e8eb; border-color: #353a43; }
  .bar select { background: #262a31; border-color: #353a43; }
  .ghost { border-color: #353a43; }
  .size { color: #9aa3ae; }
}
`;

/** 주입할 때마다 새로 정해지는 값. 확장을 새로고침하면 바뀐다 */
const BUILD_ID = `${chrome.runtime.id}:${performance.timeOrigin}:${Math.random()}`;

const MIN_W = 160;
const MIN_H = 90;

class Selector {
  private host = document.createElement('clipnote-root');
  private root: ShadowRoot;
  private layer: HTMLDivElement;
  private mask: HTMLDivElement;
  private hl: HTMLDivElement;
  private tag: HTMLSpanElement;
  private guide: HTMLDivElement;
  private bar: HTMLDivElement;
  private frame: HTMLDivElement;
  private hud: HTMLDivElement;
  private warnBox: HTMLDivElement;

  private phase: 'idle' | 'selecting' | 'confirm' | 'recording' = 'idle';
  private mode: SelectMode = 'element';
  private target: Element | null = null;
  private rect: DOMRect | null = null;
  private drag: { x: number; y: number; moved: boolean } | null = null;
  private raf = 0;
  private ro: ResizeObserver | null = null;
  private lastSent = '';
  private anchor: { el: Element; dx: number; dy: number } | null = null;
  private onUpBound = (e: MouseEvent) => this.onUp(e);
  private onKeyBound = (e: KeyboardEvent) => this.onKey(e);
  private getOptions: () => { tabAudio: boolean; language: Language } = () => ({ tabAudio: true, language: 'ko' });
  private wantScrollLock: () => boolean = () => true;
  private scrollLock: { saved: Map<Element, { x: number; y: number }>; off: () => void } | null = null;

  constructor() {
    this.root = this.host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS;
    this.layer = this.div('layer');
    this.mask = this.div('mask', this.layer);
    this.hl = this.div('hl', this.layer);
    this.tag = document.createElement('span');
    this.tag.className = 'tag';
    this.hl.append(this.tag);
    this.guide = this.div('guide', this.layer);
    const guideText = document.createElement('span');
    guideText.textContent = '영상을 클릭하거나 드래그해서 영역을 지정하세요';
    // 아이콘을 누르면 키보드 포커스가 사이드 패널로 가서 ESC가 페이지에 안 올 수 있다. 눌러서 취소하는 버튼을 둔다.
    const guideCancel = this.button('취소 (ESC)', '', () => this.cancel());
    // 안내 위에서는 영역 선택이 시작되지 않게
    this.guide.addEventListener('mousedown', (e) => e.stopPropagation());
    this.guide.addEventListener('mousemove', (e) => e.stopPropagation());
    this.guide.append(guideText, guideCancel);
    this.bar = this.div('bar', this.layer);
    this.frame = this.div('frame', this.layer);
    this.hud = this.div('hud', this.layer);
    this.warnBox = this.div('warn', this.layer);
    this.root.append(style, this.layer);
    this.layer.style.display = 'none';
    document.documentElement.append(this.host);

    chrome.runtime.onMessage.addListener((m: ContentMsg) => this.onMessage(m));
    this.layer.addEventListener('mousemove', (e) => this.onMove(e));
    this.layer.addEventListener('mousedown', (e) => this.onDown(e));
    window.addEventListener('mouseup', this.onUpBound, true);
    window.addEventListener('keydown', this.onKeyBound, true);
  }

  private div(cls: string, parent?: HTMLElement): HTMLDivElement {
    const d = document.createElement('div');
    d.className = cls;
    parent?.append(d);
    return d;
  }

  private send(msg: Msg): Promise<{ ok: boolean; error?: string }> {
    return chrome.runtime.sendMessage(msg);
  }

  // ---------- 메시지 ----------

  private onMessage(m: ContentMsg): void {
    switch (m.type) {
      case 'SELECT_START':
        this.startSelecting();
        break;
      case 'REC_STARTED':
        this.startRecordingUi();
        break;
      case 'REC_TICK':
        this.updateHud(m.elapsedMs, m.sizeBytes, m.audioLevel, m.paused);
        break;
      case 'WARN':
        this.showWarn(m.message);
        break;
      case 'TEARDOWN':
        this.teardown();
        break;
    }
  }

  // ---------- 선택 ----------

  private startSelecting(): void {
    this.phase = 'selecting';
    this.target = null;
    this.rect = null;
    this.layer.style.display = 'block';
    this.layer.className = 'layer selecting';
    this.mask.style.display = 'block';
    this.hl.style.display = 'none';
    this.hl.classList.remove('solid');
    this.guide.style.display = 'flex';
    window.focus(); // 가능하면 키보드 포커스를 페이지로 가져와 ESC가 바로 먹게 한다
    this.bar.style.display = 'none';
    this.frame.style.display = 'none';
    this.hud.style.display = 'none';
  }

  /** 영상으로 보이는 요소인지 */
  private isCandidate(el: Element): boolean {
    const r = el.getBoundingClientRect();
    if (r.width < MIN_W || r.height < MIN_H) return false;
    const tag = el.tagName;
    if (tag === 'VIDEO' || tag === 'CANVAS') return true;
    if (tag === 'IFRAME') {
      const src = (el as HTMLIFrameElement).src;
      return /youtube|vimeo|player|video|embed|zoom|twitch|kaltura|wistia|brightcove/i.test(src) || r.width * r.height > 300 * 170;
    }
    if (tag === 'IMG') return r.width * r.height > 400 * 225;
    return false;
  }

  private findCandidate(x: number, y: number): Element | null {
    this.layer.style.pointerEvents = 'none';
    const els = document.elementsFromPoint(x, y);
    this.layer.style.pointerEvents = '';
    for (const el of els) {
      if (el === this.host) continue;
      if (this.isCandidate(el)) return el;
      // 플레이어 래퍼 안의 컨트롤을 가리켜도 영상을 찾는다
      const v = el.querySelector?.('video');
      if (v && this.isCandidate(v)) {
        const vr = v.getBoundingClientRect();
        if (x >= vr.left && x <= vr.right && y >= vr.top && y <= vr.bottom) return v;
      }
    }
    return null;
  }

  private showHl(r: DOMRect | { left: number; top: number; width: number; height: number }, label: string, solid = false): void {
    Object.assign(this.hl.style, {
      display: 'block',
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
    });
    this.hl.classList.toggle('solid', solid);
    this.tag.textContent = label;
    this.mask.style.display = 'none';
  }

  private hideHl(): void {
    this.hl.style.display = 'none';
    this.mask.style.display = 'block';
  }

  private pxLabel(r: { width: number; height: number }): string {
    const d = window.devicePixelRatio || 1;
    return `${Math.round(r.width * d)} × ${Math.round(r.height * d)}`;
  }

  private onMove(e: MouseEvent): void {
    if (this.phase !== 'selecting') return;
    if (this.drag) {
      const r = this.dragRect(e);
      if (r.width > 6 || r.height > 6) {
        this.drag.moved = true;
        this.showHl(r, this.pxLabel(r));
      }
      return;
    }
    const el = this.findCandidate(e.clientX, e.clientY);
    if (el) this.showHl(el.getBoundingClientRect(), `영상 · <${el.tagName.toLowerCase()}> 클릭해서 선택`);
    else this.hideHl();
  }

  private dragRect(e: MouseEvent): DOMRect {
    const d = this.drag!;
    return new DOMRect(Math.min(d.x, e.clientX), Math.min(d.y, e.clientY), Math.abs(e.clientX - d.x), Math.abs(e.clientY - d.y));
  }

  private onDown(e: MouseEvent): void {
    if (this.phase !== 'selecting' || e.button !== 0) return;
    e.preventDefault();
    this.drag = { x: e.clientX, y: e.clientY, moved: false };
  }

  private onUp(e: MouseEvent): void {
    if (this.phase !== 'selecting' || !this.drag) return;
    e.preventDefault();
    e.stopPropagation();
    const moved = this.drag.moved;
    const r = this.dragRect(e);
    this.drag = null;
    if (moved && r.width >= 40 && r.height >= 30) {
      this.mode = 'rect';
      this.target = null;
      this.rect = r;
      this.anchor = this.findAnchor(r);
      this.confirm();
      return;
    }
    const el = this.findCandidate(e.clientX, e.clientY);
    if (el) {
      this.mode = 'element';
      this.anchor = null;
      this.target = el;
      this.rect = el.getBoundingClientRect();
      this.confirm();
    } else {
      this.hideHl();
    }
  }

  private onKey(e: KeyboardEvent): void {
    if (this.phase !== 'selecting' && this.phase !== 'confirm') return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.cancel();
    } else if (e.key === 'Enter' && this.phase === 'confirm') {
      e.preventDefault();
      e.stopPropagation();
      void this.startRecording();
    }
  }

  private confirm(): void {
    this.phase = 'confirm';
    this.layer.className = 'layer';
    this.guide.style.display = 'none';
    const r = this.rect!;
    this.showHl(r, this.mode === 'element' ? '선택됨 · 영상 요소 (스크롤해도 따라감)' : '선택됨 · 직접 지정한 영역 (스크롤해도 따라감)', true);
    this.bar.innerHTML = '';
    const size = document.createElement('span');
    size.className = 'size';
    size.textContent = `${this.pxLabel(r)} px`;
    const audio = this.labelled('탭 오디오', Object.assign(document.createElement('input'), { type: 'checkbox', checked: true }));
    const langSel = document.createElement('select');
    for (const [v, t] of [['ko', '한국어'], ['en', 'English'], ['ja', '日本語'], ['auto', '자동 감지']]) {
      langSel.append(new Option(t, v));
    }
    chrome.storage.local.get('settings').then((s) => {
      const lang = (s.settings as { stt?: { language?: Language } } | undefined)?.stt?.language;
      if (lang) langSel.value = lang;
    });
    const lang = this.labelled('언어', langSel);
    const again = this.button('다시 선택', 'ghost', () => this.startSelecting());
    const cancel = this.button('취소', 'ghost', () => this.cancel());
    const start = this.button('녹화 시작', 'rec', () => void this.startRecording());
    const lock = this.labelled('녹화 중 스크롤 잠금', Object.assign(document.createElement('input'), { type: 'checkbox', checked: true }));
    lock.title = '녹화하는 동안 페이지가 움직이지 않게 합니다. 실수로 스크롤해도 영상이 계속 녹화됩니다.';
    this.bar.append(size, audio, lock, lang, again, cancel, start);
    this.bar.style.display = 'flex';
    this.placeOutside(this.bar, r);
    this.getOptions = () => ({
      tabAudio: (audio.querySelector('input') as HTMLInputElement).checked,
      language: langSel.value as Language,
    });
    this.wantScrollLock = () => (lock.querySelector('input') as HTMLInputElement).checked;
  }

  private labelled(text: string, input: HTMLElement): HTMLLabelElement {
    const l = document.createElement('label');
    if (input instanceof HTMLInputElement) l.append(input, text);
    else l.append(text, input);
    return l;
  }

  private button(text: string, cls: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.className = cls;
    b.textContent = text;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  /** 요소를 영역 바깥 아래(공간이 없으면 위, 그래도 없으면 안쪽 위)에 둔다 */
  private placeOutside(el: HTMLElement, r: { left: number; top: number; width: number; height: number }, gap = 12): void {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const ew = el.offsetWidth;
    const eh = el.offsetHeight;
    let top = r.top + r.height + gap;
    if (top + eh > vh - 8) top = r.top - eh - gap;
    if (top < 8) top = Math.min(vh - eh - 8, Math.max(8, r.top + 8));
    el.style.top = `${top}px`;
    el.style.left = `${Math.max(8, Math.min(r.left, vw - ew - 8))}px`;
  }

  private cancel(): void {
    this.teardown();
    void this.send({ target: 'bg', type: 'SELECT_CANCEL' });
  }

  /**
   * 드래그로 그린 영역이 스크롤을 따라가도록, 그 영역을 통째로 감싸는 가장 작은 요소에 붙인다.
   * (영상이 iframe 안에 있으면 iframe이 잡힌다. 감싸는 요소가 없으면 페이지 전체에 붙는다.)
   */
  private findAnchor(r: DOMRect): { el: Element; dx: number; dy: number } | null {
    this.layer.style.pointerEvents = 'none';
    let el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    this.layer.style.pointerEvents = '';
    while (el && el !== document.documentElement) {
      const b = el.getBoundingClientRect();
      const contains = b.left <= r.left + 1 && b.top <= r.top + 1 && b.right >= r.right - 1 && b.bottom >= r.bottom - 1;
      // 화면에 고정된 요소(position: fixed)는 스크롤해도 안 움직이므로 그대로 써도 맞다
      if (contains && el !== this.host) {
        return { el, dx: r.left - b.left, dy: r.top - b.top };
      }
      el = el.parentElement;
    }
    const root = document.scrollingElement ?? document.documentElement;
    const b = root.getBoundingClientRect();
    return { el: root, dx: r.left - b.left, dy: r.top - b.top };
  }

  private currentCrop(): CropRect {
    let r = this.rect!;
    if (this.mode === 'rect' && this.anchor?.el.isConnected) {
      const b = this.anchor.el.getBoundingClientRect();
      r = new DOMRect(b.left + this.anchor.dx, b.top + this.anchor.dy, r.width, r.height);
      this.rect = r;
    }
    if (this.mode === 'element' && this.target) {
      const fs = document.fullscreenElement;
      r = fs && (fs === this.target || fs.contains(this.target)) ? new DOMRect(0, 0, window.innerWidth, window.innerHeight) : this.target.getBoundingClientRect();
      this.rect = r;
    }
    const visible = r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight && this.target?.isConnected !== false;
    return { x: r.left, y: r.top, width: r.width, height: r.height, viewportWidth: window.innerWidth, viewportHeight: window.innerHeight, visible };
  }

  private async startRecording(): Promise<void> {
    if (this.phase !== 'confirm') return;
    const opts = this.getOptions();
    // 선택용 마스크와 바가 녹화에 찍히지 않게 먼저 지운다
    this.hl.style.display = 'none';
    this.mask.style.display = 'none';
    this.bar.style.display = 'none';
    this.phase = 'recording';
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const res = await this.send({ target: 'bg', type: 'SELECT_CONFIRM', mode: this.mode, rect: this.currentCrop(), options: opts });
    if (!res?.ok) {
      this.showWarn(res?.error ?? '녹화를 시작하지 못했습니다.');
      this.phase = 'confirm';
      this.confirm();
    }
  }

  // ---------- 녹화 중 ----------

  private startRecordingUi(): void {
    this.phase = 'recording';
    this.layer.className = 'layer';
    this.hud.innerHTML = '';
    this.div('dot', this.hud);
    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = '00:00';
    const meter = this.div('meter');
    for (let i = 0; i < 5; i++) meter.append(document.createElement('i'));
    const mb = document.createElement('span');
    mb.className = 'mb';
    mb.textContent = '0.0 MB';
    const pause = this.button('일시정지', '', () => {
      const paused = this.hud.classList.contains('paused');
      void this.send({ target: 'bg', type: 'REC_CONTROL', action: paused ? 'resume' : 'pause' });
    });
    pause.dataset.role = 'pause';
    const stop = this.button('■ 정지', 'stop', () => void this.send({ target: 'bg', type: 'REC_CONTROL', action: 'stop' }));
    this.hud.append(time, meter, mb, pause, stop);
    this.hud.style.display = 'flex';
    this.frame.style.display = 'block';
    this.track();

    const watch = this.mode === 'element' ? this.target : this.anchor?.el;
    if (watch) {
      this.ro = new ResizeObserver(() => this.schedule());
      this.ro.observe(watch);
    }
    if (this.wantScrollLock()) this.lockScroll();
    window.addEventListener('scroll', this.schedule, true);
    window.addEventListener('resize', this.schedule);
    document.addEventListener('fullscreenchange', this.schedule);
  }

  private schedule = (): void => {
    if (this.raf || this.phase !== 'recording') return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.track();
    });
  };

  /** 영역 위치를 다시 계산해 테두리·HUD를 옮기고, 바뀌었으면 offscreen에 알린다 (rAF로 묶어 초당 최대 60회 이하) */
  private track(): void {
    const crop = this.currentCrop();
    const r = { left: crop.x, top: crop.y, width: crop.width, height: crop.height };
    const fs = !!document.fullscreenElement;
    // 테두리는 영역 바깥 4px에 그린다
    Object.assign(this.frame.style, {
      display: crop.visible && !fs ? 'block' : 'none',
      // 영역에서 8px 떨어진 바깥에 그린다 (녹화 영상에 섞이지 않게)
      left: `${r.left - 11}px`,
      top: `${r.top - 11}px`,
      width: `${r.width + 22}px`,
      height: `${r.height + 22}px`,
    });
    this.placeOutside(this.hud, { left: r.left, top: r.top - 12, width: r.width, height: r.height + 24 });
    const key = `${Math.round(crop.x)},${Math.round(crop.y)},${Math.round(crop.width)},${Math.round(crop.height)},${crop.viewportWidth},${crop.viewportHeight},${crop.visible}`;
    if (key !== this.lastSent) {
      this.lastSent = key;
      void chrome.runtime.sendMessage({ target: 'offscreen', type: 'CROP_UPDATE', rect: crop } satisfies Msg).catch(() => {});
    }
  }

  private updateHud(elapsedMs: number, sizeBytes: number, level: number, paused: boolean): void {
    if (this.phase !== 'recording') return;
    const t = Math.floor(elapsedMs / 1000);
    const h = Math.floor(t / 3600);
    const mm = String(Math.floor((t % 3600) / 60)).padStart(2, '0');
    const ss = String(t % 60).padStart(2, '0');
    const time = this.hud.querySelector('.time');
    if (time) time.textContent = h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
    const mb = this.hud.querySelector('.mb');
    if (mb) mb.textContent = `${(sizeBytes / 1048576).toFixed(1)} MB`;
    this.hud.querySelectorAll<HTMLElement>('.meter i').forEach((i, n) => {
      i.style.height = `${Math.max(15, Math.min(100, level * 100 * (0.6 + ((n * 37) % 5) / 6)))}%`;
    });
    this.hud.classList.toggle('paused', paused);
    const p = this.hud.querySelector<HTMLButtonElement>('[data-role="pause"]');
    if (p) p.textContent = paused ? '재개' : '일시정지';
  }

  private showWarn(message: string): void {
    this.warnBox.textContent = `⚠ ${message}`;
    this.warnBox.style.display = 'block';
    const r = this.rect ?? new DOMRect(16, 16, 0, 0);
    this.placeOutside(this.warnBox, { left: r.left, top: r.top - 60, width: r.width, height: 0 }, 8);
    setTimeout(() => (this.warnBox.style.display = 'none'), 6000);
  }

  /** 낡은 인스턴스 정리: 화면과 리스너를 모두 없앤다 */
  dispose(): void {
    this.teardown();
    window.removeEventListener('mouseup', this.onUpBound, true);
    window.removeEventListener('keydown', this.onKeyBound, true);
    this.host.remove();
  }

  /**
   * 녹화하는 동안 페이지 스크롤을 막는다. 탭 캡처는 화면에 보이는 것만 찍으므로
   * 스크롤되면 영상 대신 다른 내용이 녹화되기 때문이다.
   * 휠·터치·키보드 스크롤은 막고, 스크롤바를 끌어서 움직인 경우는 원래 위치로 되돌린다.
   */
  private lockScroll(): void {
    const saved = new Map<Element, { x: number; y: number }>();
    const root = document.scrollingElement ?? document.documentElement;
    const remember = (el: Element) => saved.set(el, { x: el.scrollLeft, y: el.scrollTop });
    remember(root);
    // 선택한 영역을 담고 있는 스크롤 영역들 (페이지 안의 스크롤 박스 포함)
    for (let el: Element | null = this.target ?? this.anchor?.el ?? null; el; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth) remember(el);
    }
    let warned = false;
    const tell = () => {
      if (warned) return;
      warned = true;
      this.showWarn('녹화 중에는 스크롤이 잠겨 있습니다. 정지하면 풀립니다.');
    };
    const block = (e: Event) => {
      if (e.composedPath().includes(this.host)) return; // 녹화 버튼(HUD) 조작은 허용
      e.preventDefault();
      tell();
    };
    const KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const editable = !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if (!editable && KEYS.has(e.key)) {
        e.preventDefault();
        tell();
      }
    };
    const onScroll = (e: Event) => {
      const el = e.target === document ? root : (e.target as Element);
      const pos = saved.get(el);
      if (pos && (el.scrollTop !== pos.y || el.scrollLeft !== pos.x)) {
        el.scrollTo({ left: pos.x, top: pos.y, behavior: 'instant' as ScrollBehavior });
        tell();
      }
    };
    window.addEventListener('wheel', block, { capture: true, passive: false });
    window.addEventListener('touchmove', block, { capture: true, passive: false });
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('scroll', onScroll, true);
    this.scrollLock = {
      saved,
      off: () => {
        window.removeEventListener('wheel', block, true);
        window.removeEventListener('touchmove', block, true);
        window.removeEventListener('keydown', onKey, true);
        document.removeEventListener('scroll', onScroll, true);
      },
    };
  }

  private teardown(): void {
    this.scrollLock?.off();
    this.scrollLock = null;
    this.phase = 'idle';
    this.drag = null;
    this.ro?.disconnect();
    this.ro = null;
    window.removeEventListener('scroll', this.schedule, true);
    window.removeEventListener('resize', this.schedule);
    document.removeEventListener('fullscreenchange', this.schedule);
    this.layer.style.display = 'none';
    this.lastSent = '';
  }
}
