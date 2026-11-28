import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import type { Msg } from '@/core/messages';

/** Dexie liveQuery. 다른 확장 페이지(offscreen)에서 바뀐 것도 반영된다. */
export function useLive<T>(query: () => Promise<T>, deps: unknown[], initial: T): T {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    const sub = liveQuery(query).subscribe({ next: setValue, error: () => {} });
    return () => sub.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return value;
}

/** 방송 메시지 구독 */
export function useBroadcast(handler: (m: Extract<Msg, { target: 'broadcast' }>) => void, deps: unknown[] = []): void {
  useEffect(() => {
    const fn = (raw: unknown) => {
      const m = raw as Msg;
      if (m.target === 'broadcast') handler(m);
      return false;
    };
    chrome.runtime.onMessage.addListener(fn);
    return () => chrome.runtime.onMessage.removeListener(fn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export function useObjectUrl(blob: Blob | undefined | null): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return setUrl(undefined);
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}
