import type { CropRect } from './types';

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const even = (n: number) => Math.max(0, Math.floor(n / 2) * 2);

/**
 * CSS px 영역을 캡처 프레임의 픽셀 영역으로 바꾼다.
 * devicePixelRatio 대신 실제 프레임 폭 / 뷰포트 폭으로 배율을 구해 확대·축소 상태에서도 맞게 한다.
 * VideoFrame visibleRect는 짝수 좌표가 안전하므로 짝수로 내리고, 프레임 밖으로 나가지 않게 자른다.
 */
export function toFrameRect(rect: CropRect, frameWidth: number, frameHeight: number): PixelRect | null {
  if (rect.viewportWidth <= 0 || rect.viewportHeight <= 0) return null;
  const sx = frameWidth / rect.viewportWidth;
  const sy = frameHeight / rect.viewportHeight;

  const left = Math.max(0, rect.x * sx);
  const top = Math.max(0, rect.y * sy);
  const right = Math.min(frameWidth, (rect.x + rect.width) * sx);
  const bottom = Math.min(frameHeight, (rect.y + rect.height) * sy);

  const x = even(left);
  const y = even(top);
  const width = Math.min(even(right - x), even(frameWidth - x));
  const height = Math.min(even(bottom - y), even(frameHeight - y));
  if (width < 16 || height < 16) return null;
  return { x, y, width, height };
}

/** 출력 해상도. 녹화 중에는 바꿀 수 없으므로 시작할 때 한 번 정한다. */
export function outputSize(px: PixelRect, maxHeight: number): { width: number; height: number } {
  if (!maxHeight || px.height <= maxHeight) return { width: px.width, height: px.height };
  const scale = maxHeight / px.height;
  return { width: even(px.width * scale), height: even(maxHeight) };
}
