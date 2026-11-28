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
export function toFrameRect(rect: CropRect, frameWidth: number, frameHeight: number, insetCss = 0): PixelRect | null {
  if (rect.viewportWidth <= 0 || rect.viewportHeight <= 0) return null;
  // 캡처 크기와 화면 비율이 다르면 크롬이 위아래(또는 좌우)에 검은 여백을 넣는다. 그 여백을 빼고 계산한다.
  const scale = Math.min(frameWidth / rect.viewportWidth, frameHeight / rect.viewportHeight);
  const ox = (frameWidth - rect.viewportWidth * scale) / 2;
  const oy = (frameHeight - rect.viewportHeight * scale) / 2;

  const left = Math.max(0, ox + (rect.x + insetCss) * scale);
  const top = Math.max(0, oy + (rect.y + insetCss) * scale);
  const right = Math.min(frameWidth, ox + (rect.x + rect.width - insetCss) * scale);
  const bottom = Math.min(frameHeight, oy + (rect.y + rect.height - insetCss) * scale);

  // 안쪽으로 맞춘다 (바깥 픽셀이 섞이지 않게)
  const x = even(Math.ceil(left) + 1);
  const y = even(Math.ceil(top) + 1);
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
