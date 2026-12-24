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

  // Probe H.264 profiles supported by the browser (Level 4.2 supports up to 1080x1920@30fps)
  const codecCandidates = [
    'avc1.64002a', // High Profile Level 4.2
    'avc1.4d002a', // Main Profile Level 4.2
    'avc1.42002a', // Baseline Level 4.2
    'avc1.4d001f', // Main Profile Level 3.1
    'avc1.42E01E', // Baseline Level 3.0
  ];

  let chosenConfig: VideoEncoderConfig | null = null;

  for (const codec of codecCandidates) {
    const candidate: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      latencyMode: 'quality',
    };
    try {
      const support = await VideoEncoder.isConfigSupported(candidate);
      if (support.supported) {
        chosenConfig = support.config ?? candidate;
        break;
      }
    } catch {
      // Try next profile
    }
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
  });

  let encoderError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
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

      // Apply gentle backpressure so memory never spikes on long 1080p renders
      while (encoder.encodeQueueSize > 8) {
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
