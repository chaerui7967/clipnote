// 크롬 전용 Insertable Streams (Breakout Box) 타입. 표준 DOM lib에 없다.
declare class MediaStreamTrackProcessor<T = VideoFrame> {
  constructor(init: { track: MediaStreamTrack; maxBufferSize?: number });
  readonly readable: ReadableStream<T>;
}

declare class MediaStreamTrackGenerator<T = VideoFrame> extends MediaStreamTrack {
  constructor(init: { kind: 'video' | 'audio' });
  readonly writable: WritableStream<T>;
}

// tabCapture getUserMedia 제약 (크롬 전용 mandatory 형식)
interface ChromeTabMediaConstraints {
  mandatory: {
    chromeMediaSource: 'tab';
    chromeMediaSourceId: string;
    maxWidth?: number;
    maxHeight?: number;
    maxFrameRate?: number;
  };
}

// Vite: 파일을 빌드 결과에 넣고 그 주소를 받는다
declare module '*?url' {
  const url: string;
  export default url;
}
