import { ArrayBufferTarget, Muxer } from 'mp4-muxer';

export interface DeterministicMp4Encoder {
  addFrame: (canvas: HTMLCanvasElement, frameIndex: number) => Promise<void>;
  finalize: () => Promise<Blob>;
  abort: () => void;
}

export async function createDeterministicMp4Encoder(options: {
  width: number;
  height: number;
  fps: number;
  bitrate: number;
}): Promise<DeterministicMp4Encoder | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }

  // Ensure even dimensions required by H.264 AVC
  const width = options.width - (options.width % 2);
  const height = options.height - (options.height % 2);
  const { fps, bitrate } = options;

  // Prefer Baseline / Constrained Baseline profiles first!
  // Baseline strictly forbids B-frames, preventing out-of-order PTS corruption on iOS/Safari VideoToolbox + mp4-muxer.
  const codecCandidates = [
    'avc1.42E02A', // Constrained Baseline Level 4.2 (supports up to 1080x1920@30fps, zero B-frames)
    'avc1.42002A', // Baseline Level 4.2
    'avc1.42E028', // Constrained Baseline Level 4.0
    'avc1.42001F', // Baseline Level 3.1 (720p)
    'avc1.4d002a', // Main Profile Level 4.2 fallback
  ];

  let chosenConfig: VideoEncoderConfig | null = null;

  // Prefer offline 'quality' mode with Constrained Baseline (strictly zero B-frames by H.264 spec)
  // so mobile hardware encoders don't drop or jitter frames under irregular offline render pacing.
  const latencyModes: LatencyMode[] = ['quality', 'realtime'];

  for (const codec of codecCandidates) {
    for (const latencyMode of latencyModes) {
      const candidate: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate,
        framerate: fps,
        latencyMode,
        // Explicit AVCC format required by mp4-muxer (Safari may otherwise emit Annex-B or break SPS/PPS)
        avc: { format: 'avc' },
      };
      try {
        const support = await VideoEncoder.isConfigSupported(candidate);
        if (support.supported) {
          chosenConfig = {
            ...(support.config ?? candidate),
            avc: { format: 'avc' },
            latencyMode,
          };
          break;
        }
      } catch {
        // Try next profile/mode
      }
    }
    if (chosenConfig) break;
  }

  if (!chosenConfig) {
    return null;
  }

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
      frameRate: fps,
    },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  let encoderError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      try {
        muxer.addVideoChunk(chunk, meta);
      } catch (err) {
        encoderError = err instanceof Error ? err : new Error(String(err));
      }
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure(chosenConfig);

  const frameDurationUs = Math.round(1_000_000 / fps);

  return {
    async addFrame(canvas: HTMLCanvasElement, frameIndex: number): Promise<void> {
      if (encoderError) {
        throw encoderError;
      }
      if (encoder.state === 'closed') {
        throw new Error('影片編碼器已關閉');
      }

      // Apply steady backpressure so mobile hardware encoders never overflow or drop frames
      while (encoder.encodeQueueSize > 4) {
        await new Promise((r) => window.setTimeout(r, 8));
        if (encoderError) throw encoderError;
      }

      const timestampUs = Math.round((frameIndex * 1_000_000) / fps);
      const frame = new VideoFrame(canvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });
      try {
        encoder.encode(frame, { keyFrame: frameIndex % (fps * 2) === 0 });
      } finally {
        frame.close();
      }
    },

    async finalize(): Promise<Blob> {
      if (encoderError) {
        throw encoderError;
      }
      await encoder.flush();
      if (encoder.state !== 'closed') {
        encoder.close();
      }
      muxer.finalize();
      return new Blob([target.buffer], { type: 'video/mp4' });
    },

    abort(): void {
      try {
        if (encoder.state !== 'closed') {
          encoder.close();
        }
      } catch {
        // Ignore cleanup errors
      }
    },
  };
}
