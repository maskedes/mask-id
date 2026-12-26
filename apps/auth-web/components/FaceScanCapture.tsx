'use client';

import { useEffect, useRef, useState } from 'react';
import {
  cameraSupported,
  faceDetectionSupported,
  scanFace,
  startCamera,
  stopCamera,
} from '@/lib/face-scan';

interface Props {
  onCapture: (descriptor: string) => void;
  label?: string;
}

/** Camera preview that scans a real face and yields only a one-way descriptor. */
export default function FaceScanCapture({ onCapture, label = 'Scan face' }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [active, setActive] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => () => stopCamera(streamRef.current), []);

  async function start() {
    setMessage('');
    try {
      if (!videoRef.current) return;
      streamRef.current = await startCamera(videoRef.current);
      setActive(true);
      if (!faceDetectionSupported()) {
        setMessage('Face detection is not available in this browser; a centred camera crop will be hashed. Chrome or Edge provides on-device face detection.');
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not start camera');
    }
  }

  function stop() {
    stopCamera(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setActive(false);
  }

  async function capture() {
    if (!videoRef.current) return;
    try {
      const result = await scanFace(videoRef.current);
      if (!result.detected && faceDetectionSupported()) {
        setMessage('No face detected. Please face the camera and try again.');
        return;
      }
      onCapture(result.descriptor);
      setMessage(result.detected ? 'Face captured. Only a one-way hash is stored.' : 'Camera frame captured.');
      stop();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Face scan failed');
    }
  }

  return (
    <div className="face-scan">
      <video ref={videoRef} playsInline muted style={{ display: active ? 'block' : 'none' }} />
      {!cameraSupported() && (
        <p className="muted">Camera is not available in this browser.</p>
      )}
      <div className="actions">
        {!active ? (
          <button type="button" className="secondary" onClick={start} disabled={!cameraSupported()}>
            {label}
          </button>
        ) : (
          <>
            <button type="button" onClick={capture}>Capture</button>
            <button type="button" className="secondary" onClick={stop}>Cancel</button>
          </>
        )}
      </div>
      {message && <p className="muted">{message}</p>}
    </div>
  );
}
