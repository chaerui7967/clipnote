import { describe, expect, it } from 'vitest';
import { Chunker, type AudioChunk } from '../src/core/chunker';
import { outputSize, toFrameRect } from '../src/core/crop';
import { clock, toMarkdown, toSrt, toVtt } from '../src/core/format';
import { mergeChunk, similar } from '../src/core/merge';
import type { CropRect } from '../src/core/types';

const crop = (p: Partial<CropRect>): CropRect => ({
  x: 0, y: 0, width: 100, height: 100, viewportWidth: 1000, viewportHeight: 500, visible: true, ...p,
});

describe('toFrameRect', () => {
  it('프레임 폭 / 뷰포트 폭으로 배율을 구한다 (DPR 2)', () => {
    expect(toFrameRect(crop({ x: 101, y: 51, width: 401, height: 225 }), 2000, 1000)).toEqual({ x: 202, y: 102, width: 802, height: 450 });
  });
  it('짝수로 내리고 프레임 밖은 잘라낸다', () => {
    const r = toFrameRect(crop({ x: 900, y: -20, width: 300, height: 200 }), 1001, 501)!;
    expect(r.x % 2).toBe(0);
    expect(r.y).toBe(0);
    expect(r.x + r.width).toBeLessThanOrEqual(1001);
    expect(r.height).toBe(180);
  });
  it('캡처에 좌우 검은 여백(레터박스)이 있으면 그만큼 밀어서 계산한다', () => {
    // 화면 1000×500(2:1)을 1920×1080(16:9)으로 캡처 → 배율 1.92, 위아래 여백 60px
    const r = toFrameRect(crop({ x: 0, y: 0, width: 1000, height: 500 }), 1920, 1080)!;
    expect(r.y).toBeGreaterThanOrEqual(60);
    expect(r.y + r.height).toBeLessThanOrEqual(1020);
    expect(r.x).toBeLessThanOrEqual(2);
  });
  it('가장자리를 안쪽으로 줄이면 바깥 테두리가 섞이지 않는다', () => {
    const r = toFrameRect(crop({ x: 100, y: 100, width: 200, height: 100 }), 1000, 500, 2)!;
    expect(r.x).toBeGreaterThanOrEqual(102);
    expect(r.x + r.width).toBeLessThanOrEqual(298);
    expect(r.y + r.height).toBeLessThanOrEqual(198);
  });
  it('너무 작거나 화면 밖이면 null', () => {
    expect(toFrameRect(crop({ x: 2000 }), 1000, 500)).toBeNull();
    expect(toFrameRect(crop({ width: 4, height: 4 }), 1000, 500)).toBeNull();
  });
  it('최대 높이에 맞춰 출력 크기를 줄인다', () => {
    expect(outputSize({ x: 0, y: 0, width: 3840, height: 2160 }, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(outputSize({ x: 0, y: 0, width: 1280, height: 720 }, 1080)).toEqual({ width: 1280, height: 720 });
  });
});

describe('Chunker', () => {
  const SR = 1000; // 테스트용 낮은 샘플레이트
  const tone = (sec: number) => Float32Array.from({ length: sec * SR }, (_, i) => 0.5 * Math.sin(i));
  const silence = (sec: number) => new Float32Array(sec * SR);
  const make = () => {
    const out: AudioChunk[] = [];
    const c = new Chunker((x) => out.push(x), { sampleRate: SR, minSec: 25, maxSec: 35, overlapSec: 1, silenceSec: 0.3 });
    return { c, out };
  };

  it('25초 이후 무음에서 자르고 다음 청크는 1초 겹쳐 시작한다', () => {
    const { c, out } = make();
    c.push(tone(27));
    c.push(silence(1));
    c.push(tone(10));
    expect(out).toHaveLength(1);
    const cutSec = out[0]!.samples.length / SR;
    expect(cutSec).toBeGreaterThan(27);
    expect(cutSec).toBeLessThan(28);
    c.flush();
    expect(out).toHaveLength(2);
    expect(out[1]!.overlapMs).toBe(1000);
    expect(out[1]!.startMs).toBe(Math.round((cutSec - 1) * 1000));
  });

  it('무음이 없으면 35초 안에서 자른다', () => {
    const { c, out } = make();
    c.push(tone(40));
    expect(out).toHaveLength(1);
    expect(out[0]!.samples.length / SR).toBeLessThanOrEqual(35);
    expect(out[0]!.startMs).toBe(0);
    expect(out[0]!.overlapMs).toBe(0);
  });

  it('남은 소리가 0.5초 미만이면 flush에서 버린다', () => {
    const { c, out } = make();
    c.push(tone(0.3));
    c.flush();
    expect(out).toHaveLength(0);
  });
});

describe('mergeChunk', () => {
  it('청크 시각을 녹화 기준으로 바꾼다', () => {
    expect(mergeChunk([], [{ startMs: 0, endMs: 2000, text: ' 안녕하세요 ' }], 0, 0)).toEqual([{ startMs: 0, endMs: 2000, text: '안녕하세요' }]);
  });
  it('겹침 구간 안의 세그먼트와 같은 말 반복은 버린다', () => {
    const prev = [{ startMs: 26000, endMs: 29000, text: '경사하강법은 기울기 반대 방향으로 이동합니다.' }];
    const segs = [
      { startMs: 0, endMs: 800, text: '이동합니다.' },
      { startMs: 600, endMs: 2500, text: '경사하강법은 기울기 반대 방향으로 이동합니다' },
      { startMs: 2500, endMs: 5000, text: '학습률이 중요합니다.' },
    ];
    const out = mergeChunk(prev, segs, 28000, 1000);
    expect(out.map((s) => s.text)).toEqual(['학습률이 중요합니다.']);
    expect(out[0]!.startMs).toBe(30500);
  });
  it('similar는 공백·문장부호를 무시한다', () => {
    expect(similar('안녕 하세요.', '안녕하세요')).toBe(true);
    expect(similar('완전히 다른 문장', '학습률')).toBe(false);
  });
});

describe('format', () => {
  const segs = [
    { startMs: 0, endMs: 1500, text: '첫 문장' },
    { startMs: 3_723_004, endMs: 3_725_000, text: '둘째' },
  ];
  it('clock', () => {
    expect(clock(65_000)).toBe('01:05');
    expect(clock(3_723_004)).toBe('01:02:03');
  });
  it('SRT / VTT', () => {
    expect(toSrt(segs)).toContain('1\n00:00:00,000 --> 00:00:01,500\n첫 문장');
    expect(toSrt(segs)).toContain('2\n01:02:03,004 --> 01:02:05,000\n둘째');
    expect(toVtt(segs).startsWith('WEBVTT\n\n00:00:00.000 --> 00:00:01.500')).toBe(true);
  });
  it('마크다운에 요약·챕터·스크립트가 들어간다', () => {
    const md = toMarkdown(
      { title: '강의', sourceUrl: 'https://x.test', createdAt: 0, durationMs: 60_000 },
      { title: '노트', summary: ['요점'], chapters: [{ startMs: 12_000, title: '도입', points: ['a'] }], keyTerms: [], actionItems: ['과제'] },
      segs,
    );
    expect(md).toContain('# 노트');
    expect(md).toContain('### [00:12] 도입');
    expect(md).toContain('- [ ] 과제');
    expect(md).toContain('**[00:00]** 첫 문장');
  });
});

import { friendlyHostError, HOST_NOT_INSTALLED, HOST_NOT_REGISTERED } from '../src/core/host';

describe('friendlyHostError: 설치 안내는 Host가 정말 없을 때만', () => {
  it('Host 없음 → 설치 안내', () => {
    expect(friendlyHostError('Specified native messaging host not found.')).toBe(HOST_NOT_INSTALLED);
  });
  it('설치돼 있지만 이 확장 미등록 → 등록 안내 (설치 안내 아님)', () => {
    expect(friendlyHostError('Access to the specified native messaging host is forbidden.')).toBe(HOST_NOT_REGISTERED);
  });
  it('Host가 잠깐 꺼짐 → 설치 안내 아님', () => {
    const m = friendlyHostError('Native host has exited.');
    expect(m).not.toBe(HOST_NOT_INSTALLED);
    expect(m).not.toBe(HOST_NOT_REGISTERED);
  });
});

import { compareVersion } from '../src/core/host';

describe('compareVersion: Host 자동 업데이트 판단', () => {
  it('낮은 버전이면 음수', () => {
    expect(compareVersion('0.1.0', '0.2.0')).toBeLessThan(0);
    expect(compareVersion('0.2.0', '0.10.0')).toBeLessThan(0);
  });
  it('같거나 높으면 0 이상', () => {
    expect(compareVersion('0.2.0', '0.2.0')).toBe(0);
    expect(compareVersion('1.0', '0.9.9')).toBeGreaterThan(0);
  });
});
