import { db } from './db';
import { safeFilename } from './format';
import type { Settings } from './settings';

/**
 * 내보내기 파일 저장.
 * - downloads: 크롬 다운로드 폴더 안의 하위 폴더 (크롬 API는 다운로드 폴더 밖에 직접 못 쓴다)
 * - ask: 저장할 때마다 위치를 묻는다
 * - folder: 사용자가 고른 폴더에 바로 쓴다 (File System Access API, 폴더 핸들을 IndexedDB에 보관)
 */

const HANDLE_KEY = 'saveFolder';

interface PermissionHandle {
  queryPermission(d: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(d: { mode: 'readwrite' }): Promise<PermissionState>;
}

export async function getSaveFolder(): Promise<FileSystemDirectoryHandle | undefined> {
  const row = await db.kv.get(HANDLE_KEY);
  return row?.value as FileSystemDirectoryHandle | undefined;
}

/** 폴더 선택 창 (사용자 클릭 안에서 불러야 한다) */
export async function pickSaveFolder(): Promise<FileSystemDirectoryHandle | undefined> {
  const picker = (window as unknown as { showDirectoryPicker?: (o: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
  if (!picker) throw new Error('이 브라우저는 폴더 선택을 지원하지 않습니다.');
  try {
    const handle = await picker({ id: 'clipnote-save', mode: 'readwrite', startIn: 'downloads' });
    await db.kv.put({ key: HANDLE_KEY, value: handle });
    return handle;
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return undefined; // 취소
    throw e;
  }
}

export async function clearSaveFolder(): Promise<void> {
  await db.kv.delete(HANDLE_KEY);
}

/** 쓰기 권한 확인. 브라우저를 다시 켜면 한 번 더 허용을 물을 수 있다 (사용자 클릭 안에서 불러야 함) */
async function ensurePermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  const h = handle as unknown as PermissionHandle;
  if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
  return (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
}

async function exists(dir: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch {
    return false;
  }
}

/** 같은 이름이 있으면 "이름 (1).확장자" 로 */
async function uniqueName(dir: FileSystemDirectoryHandle, base: string, ext: string): Promise<string> {
  let name = `${base}.${ext}`;
  for (let i = 1; (await exists(dir, name)) && i < 1000; i++) name = `${base} (${i}).${ext}`;
  return name;
}

function cleanSubfolder(s: string): string {
  return s
    .split(/[\\/]+/)
    .map((p) => safeFilename(p).replace(/^\.+$/, ''))
    .filter(Boolean)
    .join('/');
}

/** 저장하고, 어디에 저장했는지 사람이 읽을 수 있는 말로 돌려준다 */
export async function saveExport(blob: Blob, title: string, ext: string, save: Settings['save']): Promise<string> {
  const base = safeFilename(title);

  if (save.mode === 'folder') {
    const dir = await getSaveFolder();
    if (!dir) throw new Error('저장 폴더가 정해지지 않았습니다. 설정 → 저장 위치에서 폴더를 골라 주세요.');
    if (!(await ensurePermission(dir))) throw new Error(`'${dir.name}' 폴더에 쓰기 권한이 없습니다. 다시 눌러 허용해 주세요.`);
    const name = await uniqueName(dir, base, ext);
    const file = await dir.getFileHandle(name, { create: true });
    const w = await file.createWritable();
    await w.write(blob);
    await w.close();
    return `${dir.name}\\${name}`;
  }

  const url = URL.createObjectURL(blob);
  try {
    const sub = cleanSubfolder(save.subfolder);
    const filename = save.mode === 'ask' ? `${base}.${ext}` : `${sub ? `${sub}/` : ''}${base}.${ext}`;
    const id = await chrome.downloads.download({ url, filename, saveAs: save.mode === 'ask', conflictAction: 'uniquify' });
    const [item] = await chrome.downloads.search({ id });
    return item?.filename || (save.mode === 'ask' ? '고른 위치' : `다운로드\\${filename.replace(/\//g, '\\')}`);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
