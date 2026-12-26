'use client';

/**
 * Real camera face scanning for MIRP recovery enrollment.
 *
 * A frame is captured from the device camera with getUserMedia. When the
 * browser exposes the Shape Detection API (FaceDetector), the face bounding
 * box is used; otherwise a centred crop is used. A normalised difference hash
 * of the face crop is returned. Only that hash is sent to M-ID — no image or
 * video frame ever leaves the browser.
 */

interface DetectedFace {
  boundingBox: { x: number; y: number; width: number; height: number };
}

type FaceDetectorLike = new (options?: object) => {
  detect(source: HTMLVideoElement): Promise<DetectedFace[]>;
};

function detectorConstructor(): FaceDetectorLike | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { FaceDetector?: FaceDetectorLike }).FaceDetector;
  return candidate ?? null;
}

export function faceDetectionSupported(): boolean {
  return Boolean(detectorConstructor());
}

export function cameraSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
}

export async function startCamera(video: HTMLVideoElement): Promise<MediaStream> {
  if (!cameraSupported()) throw new Error('Camera is not available in this browser');
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false,
  });
  video.srcObject = stream;
  await video.play();
  return stream;
}

export function stopCamera(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

export interface FaceScanResult {
  /** Normalised 16x16 difference hash of the face crop. */
  descriptor: string;
  /** True when the browser's FaceDetector positively located a face. */
  detected: boolean;
}

/** Capture the current video frame and derive a stable face descriptor. */
export async function scanFace(video: HTMLVideoElement): Promise<FaceScanResult> {
  if (!video.videoWidth || !video.videoHeight) throw new Error('Camera is not ready yet');

  const Detector = detectorConstructor();
  let box = {
    x: 0,
    y: 0,
    width: video.videoWidth,
    height: video.videoHeight,
  };
  let detected = false;
  if (Detector) {
    try {
      const faces = await new Detector({ maxDetectedFaces: 1, fastMode: false }).detect(video);
      if (faces[0]) {
        const source = faces[0].boundingBox;
        const padding = Math.max(source.width, source.height) * 0.15;
        box = {
          x: Math.max(0, source.x - padding),
          y: Math.max(0, source.y - padding),
          width: Math.min(video.videoWidth, source.width + padding * 2),
          height: Math.min(video.videoHeight, source.height + padding * 2),
        };
        detected = true;
      }
    } catch {
      // Detection is best-effort; continue with a centred crop.
    }
  }

  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas is not available in this browser');
  context.drawImage(
    video,
    box.x,
    box.y,
    box.width,
    box.height,
    0,
    0,
    size,
    size,
  );
  const pixels = context.getImageData(0, 0, size, size).data;
  const luminance = new Array<number>(size * size);
  let total = 0;
  for (let i = 0; i < luminance.length; i += 1) {
    const offset = i * 4;
    const value = pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114;
    luminance[i] = value;
    total += value;
  }
  const mean = total / luminance.length;

  // Downscale to 16x16 by block averaging, then encode a difference hash.
  let descriptor = '';
  for (let by = 0; by < 16; by += 1) {
    for (let bx = 0; bx < 16; bx += 1) {
      let block = 0;
      for (let y = 0; y < 4; y += 1) {
        for (let x = 0; x < 4; x += 1) {
          block += luminance[(by * 4 + y) * size + bx * 4 + x];
        }
      }
      const value = block > 16 * mean ? 1 : 0;
      descriptor += value ? '1' : '0';
    }
  }

  // Pack the 256 bits into 64 hex characters.
  let packed = '';
  for (let i = 0; i < descriptor.length; i += 4) {
    packed += parseInt(descriptor.slice(i, i + 4), 2).toString(16);
  }
  return { descriptor: packed, detected };
}
