import React, { useEffect, useRef, useState } from 'react';
import {
  BrowserMultiFormatReader,
  HTMLCanvasElementLuminanceSource,
} from '@zxing/browser';
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  GlobalHistogramBinarizer,
  HybridBinarizer,
  InvertedLuminanceSource,
  MultiFormatReader,
} from '@zxing/library';
import {
  AlertCircle,
  Aperture,
  Camera,
  CheckCircle2,
  Flashlight,
  ImageUp,
  RefreshCw,
  ScanLine,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from 'lucide-react';

export interface ScanFeedbackState {
  status: 'success' | 'error';
  code: string;
  message: string;
  timestamp: number;
}

type CameraPermissionState = 'checking' | 'granted' | 'prompt' | 'denied' | 'unsupported';
type LockFlashState = 'idle' | 'success' | 'error';

interface BarcodeScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (code: string) => boolean;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  lastScan?: ScanFeedbackState | null;
  cartItemCount?: number;
  mode?: 'pos' | 'capture';
  title?: string;
  subtitle?: string;
  singleScan?: boolean;
}

interface NativeBarcodeResult {
  rawValue?: string;
}

interface NativeBarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<NativeBarcodeResult[]>;
}

interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): NativeBarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

interface ExtendedCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
  focusMode?: string[];
  exposureMode?: string[];
  whiteBalanceMode?: string[];
  zoom?: { min: number; max: number; step?: number };
}

interface CapturePreviewState {
  dataUrl: string;
  status: 'scanning' | 'matched' | 'not_found' | 'error';
  code?: string;
  message: string;
}

const FAST_RETAIL_FORMATS = [
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.ITF,
  BarcodeFormat.QR_CODE,
];

const ALL_SUPPORTED_FORMATS = [
  ...FAST_RETAIL_FORMATS,
  BarcodeFormat.CODE_93,
  BarcodeFormat.CODABAR,
  BarcodeFormat.DATA_MATRIX,
];

const NATIVE_FORMAT_CANDIDATES = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'itf',
  'codabar',
  'qr_code',
  'data_matrix',
];

function createFastReader(): MultiFormatReader {
  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, FAST_RETAIL_FORMATS);
  hints.set(DecodeHintType.TRY_HARDER, false);
  const reader = new MultiFormatReader();
  reader.setHints(hints);
  return reader;
}

function createDeepReader(): MultiFormatReader {
  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, ALL_SUPPORTED_FORMATS);
  hints.set(DecodeHintType.TRY_HARDER, true);
  const reader = new MultiFormatReader();
  reader.setHints(hints);
  return reader;
}

async function createNativeBarcodeDetector(): Promise<NativeBarcodeDetectorLike | null> {
  if (typeof window === 'undefined') return null;
  const DetectorCtor = (
    window as unknown as { BarcodeDetector?: NativeBarcodeDetectorConstructor }
  ).BarcodeDetector;
  if (!DetectorCtor) return null;

  try {
    let formats = NATIVE_FORMAT_CANDIDATES;
    if (typeof DetectorCtor.getSupportedFormats === 'function') {
      const supported = await DetectorCtor.getSupportedFormats();
      const matched = NATIVE_FORMAT_CANDIDATES.filter((fmt) => supported.includes(fmt));
      if (matched.length === 0) return null;
      formats = matched;
    }
    return new DetectorCtor({ formats });
  } catch {
    return null;
  }
}

function decodeCanvasWithReader(
  canvas: HTMLCanvasElement,
  reader: MultiFormatReader,
  options?: { useGlobalBinarizer?: boolean; inverted?: boolean }
): string | null {
  try {
    const baseSource = new HTMLCanvasElementLuminanceSource(canvas);
    const source = options?.inverted ? new InvertedLuminanceSource(baseSource) : baseSource;
    const binarizer = options?.useGlobalBinarizer
      ? new GlobalHistogramBinarizer(source)
      : new HybridBinarizer(source);
    const bitmap = new BinaryBitmap(binarizer);
    const result = reader.decodeWithState(bitmap);
    const text = result?.getText()?.trim();
    return text || null;
  } catch {
    return null;
  } finally {
    try {
      reader.reset();
    } catch {
      // Ignore reset errors
    }
  }
}

function drawCroppedRegion(
  targetCanvas: HTMLCanvasElement,
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  srcW: number,
  srcH: number,
  cropWidthRatio: number,
  cropHeightRatio: number,
  maxWidth: number
): boolean {
  if (srcW < 2 || srcH < 2) return false;
  const cropW = Math.max(1, Math.round(srcW * cropWidthRatio));
  const cropH = Math.max(1, Math.round(srcH * cropHeightRatio));
  const sx = Math.max(0, Math.round((srcW - cropW) / 2));
  const sy = Math.max(0, Math.round((srcH - cropH) / 2));
  const scale = cropW > maxWidth ? maxWidth / cropW : 1;
  const dstW = Math.max(1, Math.round(cropW * scale));
  const dstH = Math.max(1, Math.round(cropH * scale));

  if (targetCanvas.width !== dstW) targetCanvas.width = dstW;
  if (targetCanvas.height !== dstH) targetCanvas.height = dstH;

  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  ctx.drawImage(source, sx, sy, cropW, cropH, 0, 0, dstW, dstH);
  return true;
}

function buildContrastEnhancedCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return out;
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, out.width, out.height);
  const data = img.data;

  // Sample luminance bounds to stretch faded/glare-heavy barcode contrast
  let minLum = 255;
  let maxLum = 0;
  for (let i = 0; i < data.length; i += 16) {
    const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    if (lum < minLum) minLum = lum;
    if (lum > maxLum) maxLum = lum;
  }
  const range = Math.max(1, maxLum - minLum);
  const contrastFactor = range < 180 ? 255 / range : 1.35;
  const offset = range < 180 ? minLum : 128 - 128 / contrastFactor;

  for (let i = 0; i < data.length; i += 4) {
    const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    const stretched = Math.max(0, Math.min(255, Math.round((lum - offset) * contrastFactor)));
    data[i] = stretched;
    data[i + 1] = stretched;
    data[i + 2] = stretched;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

function buildRotatedCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = src.height;
  out.height = src.width;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return out;
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return out;
}

async function decodeStillCanvasMultiPass(
  fullCanvas: HTMLCanvasElement,
  nativeDetector: NativeBarcodeDetectorLike | null,
  deepReader: MultiFormatReader
): Promise<string | null> {
  // 1. Hardware-accelerated native detector on full frame
  if (nativeDetector) {
    try {
      const results = await nativeDetector.detect(fullCanvas);
      const hit = results.find((r) => typeof r.rawValue === 'string' && r.rawValue.trim().length > 0);
      if (hit?.rawValue) return hit.rawValue.trim();
    } catch {
      // Fall through to ZXing passes
    }
  }

  // 2. Full frame ZXing (Hybrid + GlobalHistogram)
  let decoded =
    decodeCanvasWithReader(fullCanvas, deepReader) ||
    decodeCanvasWithReader(fullCanvas, deepReader, { useGlobalBinarizer: true });
  if (decoded) return decoded;

  // 3. Center reticle crop (zooms into aiming area for small barcodes)
  const cropCanvas = document.createElement('canvas');
  if (drawCroppedRegion(cropCanvas, fullCanvas, fullCanvas.width, fullCanvas.height, 0.84, 0.56, 1000)) {
    decoded =
      decodeCanvasWithReader(cropCanvas, deepReader) ||
      decodeCanvasWithReader(cropCanvas, deepReader, { useGlobalBinarizer: true });
    if (decoded) return decoded;
  }

  // 4. Contrast-enhanced pass for glare/dim/faded labels
  const highContrast = buildContrastEnhancedCanvas(cropCanvas.width > 0 ? cropCanvas : fullCanvas);
  if (nativeDetector) {
    try {
      const results = await nativeDetector.detect(highContrast);
      const hit = results.find((r) => typeof r.rawValue === 'string' && r.rawValue.trim().length > 0);
      if (hit?.rawValue) return hit.rawValue.trim();
    } catch {
      // Continue
    }
  }
  decoded =
    decodeCanvasWithReader(highContrast, deepReader) ||
    decodeCanvasWithReader(highContrast, deepReader, { useGlobalBinarizer: true });
  if (decoded) return decoded;

  // 5. Inverted luminance pass for white-on-dark barcodes
  decoded = decodeCanvasWithReader(fullCanvas, deepReader, { inverted: true });
  if (decoded) return decoded;

  // 6. 90-degree rotated pass for vertical bottle/can barcodes
  const rotated = buildRotatedCanvas(fullCanvas);
  if (nativeDetector) {
    try {
      const results = await nativeDetector.detect(rotated);
      const hit = results.find((r) => typeof r.rawValue === 'string' && r.rawValue.trim().length > 0);
      if (hit?.rawValue) return hit.rawValue.trim();
    } catch {
      // Continue
    }
  }
  return (
    decodeCanvasWithReader(rotated, deepReader) ||
    decodeCanvasWithReader(rotated, deepReader, { useGlobalBinarizer: true })
  );
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to load image'));
    };
    img.src = objectUrl;
  });
}

export function BarcodeScannerModal({
  open,
  onClose,
  onDetected,
  soundEnabled = true,
  onToggleSound,
  lastScan = null,
  cartItemCount = 0,
  mode = 'pos',
  title,
  subtitle,
  singleScan = false,
}: BarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const activeTrackRef = useRef<MediaStreamTrack | null>(null);
  const nativeDetectorRef = useRef<NativeBarcodeDetectorLike | null>(null);
  const fastReaderRef = useRef<MultiFormatReader | null>(null);
  const deepReaderRef = useRef<MultiFormatReader | null>(null);
  const workCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [requestedDeviceId, setRequestedDeviceId] = useState<string>('');
  const [activeDeviceId, setActiveDeviceId] = useState<string>('');
  const [continuousMode, setContinuousMode] = useState(!singleScan);
  const continuousRef = useRef(continuousMode);
  continuousRef.current = continuousMode;

  const [permissionState, setPermissionState] = useState<CameraPermissionState>('checking');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [initializing, setInitializing] = useState(false);
  const [engineLabel, setEngineLabel] = useState<'native' | 'hybrid' | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number } | null>(
    null
  );
  const [zoomLevel, setZoomLevel] = useState(1);
  const [retryCounter, setRetryCounter] = useState(0);
  const [lockFlash, setLockFlash] = useState<LockFlashState>('idle');

  const [manualFallback, setManualFallback] = useState('');
  const [capturingStill, setCapturingStill] = useState(false);
  const [capturePreview, setCapturePreview] = useState<CapturePreviewState | null>(null);

  const lastTriggerRef = useRef<{ code: string; at: number; ok: boolean }>({
    code: '',
    at: 0,
    ok: false,
  });

  useEffect(() => {
    if (open) {
      setContinuousMode(!singleScan);
      setManualFallback('');
      setCapturePreview(null);
      setLockFlash('idle');
      lastTriggerRef.current = { code: '', at: 0, ok: false };
    }
  }, [open, singleScan, mode]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  const triggerLockFlash = (status: 'success' | 'error') => {
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    setLockFlash(status);
    flashTimerRef.current = window.setTimeout(() => {
      setLockFlash('idle');
      flashTimerRef.current = null;
    }, status === 'success' ? 280 : 360);
  };

  const stopCurrentStream = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    activeTrackRef.current = null;
    setTorchSupported(false);
    setTorchEnabled(false);
    setZoomRange(null);
    setZoomLevel(1);
    setEngineLabel(null);

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current?.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((t) => t.stop());
      videoRef.current.srcObject = null;
    }
  };

  const handleResolvedCode = (rawText: string, source: 'live' | 'still' | 'manual'): boolean => {
    const code = rawText.trim();
    if (!code) return false;

    const now = Date.now();
    if (source === 'live') {
      const cooldownMs = lastTriggerRef.current.ok ? 950 : 450;
      if (
        lastTriggerRef.current.code === code &&
        now - lastTriggerRef.current.at < cooldownMs
      ) {
        return false;
      }
    }

    const ok = onDetectedRef.current(code);
    lastTriggerRef.current = { code, at: now, ok };
    triggerLockFlash(ok ? 'success' : 'error');

    if (ok && !continuousRef.current) {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = window.setTimeout(() => {
        stopCurrentStream();
        onCloseRef.current();
      }, 170);
    }
    return ok;
  };

  // Monitor browser camera permission state while modal is open
  useEffect(() => {
    if (!open) return;
    let active = true;
    let permStatus: PermissionStatus | null = null;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setPermissionState('unsupported');
      return;
    }

    if (navigator.permissions && typeof navigator.permissions.query === 'function') {
      navigator.permissions
        .query({ name: 'camera' as PermissionName })
        .then((status) => {
          if (!active) return;
          permStatus = status;
          setPermissionState(status.state as CameraPermissionState);
          status.onchange = () => {
            if (active) {
              setPermissionState(status.state as CameraPermissionState);
            }
          };
        })
        .catch(() => {
          if (active) setPermissionState('prompt');
        });
    } else {
      setPermissionState('prompt');
    }

    return () => {
      active = false;
      if (permStatus) {
        permStatus.onchange = null;
      }
    };
  }, [open, retryCounter]);

  // Direct high-speed camera stream + hybrid BarcodeDetector / cropped-ROI ZXing loop
  useEffect(() => {
    if (!open) {
      stopCurrentStream();
      return;
    }

    let cancelled = false;
    let scanTimerId: number | null = null;
    let scanning = false;
    let missCount = 0;

    setCameraError(null);
    setInitializing(true);

    const ensureReaders = () => {
      if (!fastReaderRef.current) fastReaderRef.current = createFastReader();
      if (!deepReaderRef.current) deepReaderRef.current = createDeepReader();
      if (!workCanvasRef.current) {
        workCanvasRef.current = document.createElement('canvas');
      }
    };

    const startScanner = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setPermissionState('unsupported');
        setCameraError(
          'Camera access is unavailable in this browser context. Use a USB/Bluetooth scanner, upload a barcode photo, or enter codes manually.'
        );
        setInitializing(false);
        return;
      }

      try {
        ensureReaders();
        const [nativeDetector, stream] = await Promise.all([
          createNativeBarcodeDetector(),
          navigator.mediaDevices.getUserMedia({
            audio: false,
            video: requestedDeviceId
              ? {
                  deviceId: { exact: requestedDeviceId },
                  width: { ideal: 1280, min: 640 },
                  height: { ideal: 720, min: 480 },
                  frameRate: { ideal: 30 },
                }
              : {
                  facingMode: { ideal: 'environment' },
                  width: { ideal: 1280, min: 640 },
                  height: { ideal: 720, min: 480 },
                  frameRate: { ideal: 30 },
                },
          }),
        ]);

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        nativeDetectorRef.current = nativeDetector;
        setEngineLabel(nativeDetector ? 'native' : 'hybrid');

        streamRef.current = stream;
        const videoEl = videoRef.current;
        if (!videoEl) {
          stream.getTracks().forEach((t) => t.stop());
          setInitializing(false);
          return;
        }

        videoEl.srcObject = stream;
        videoEl.setAttribute('playsinline', 'true');
        await videoEl.play();

        if (cancelled) {
          stopCurrentStream();
          return;
        }

        setPermissionState('granted');
        setInitializing(false);

        // Configure continuous autofocus, exposure, white balance, torch, and zoom when supported
        const track = stream.getVideoTracks()[0] || null;
        activeTrackRef.current = track;
        if (track) {
          const settings = track.getSettings();
          if (settings.deviceId) {
            setActiveDeviceId(settings.deviceId);
          }

          const caps =
            typeof track.getCapabilities === 'function'
              ? (track.getCapabilities() as ExtendedCapabilities)
              : null;

          if (caps) {
            setTorchSupported(Boolean(caps.torch));
            if (caps.zoom && caps.zoom.max > caps.zoom.min) {
              const step = caps.zoom.step && caps.zoom.step > 0 ? caps.zoom.step : 0.1;
              setZoomRange({ min: caps.zoom.min, max: Math.min(caps.zoom.max, 4), step });
              const currentZoom =
                typeof (settings as MediaTrackSettings & { zoom?: number }).zoom === 'number'
                  ? ((settings as MediaTrackSettings & { zoom?: number }).zoom as number)
                  : caps.zoom.min;
              setZoomLevel(currentZoom);
            }

            const advancedTuning: Record<string, string> = {};
            if (caps.focusMode?.includes('continuous')) advancedTuning.focusMode = 'continuous';
            if (caps.exposureMode?.includes('continuous')) {
              advancedTuning.exposureMode = 'continuous';
            }
            if (caps.whiteBalanceMode?.includes('continuous')) {
              advancedTuning.whiteBalanceMode = 'continuous';
            }
            if (Object.keys(advancedTuning).length > 0) {
              void track
                .applyConstraints({
                  advanced: [advancedTuning as unknown as MediaTrackConstraintSet],
                })
                .catch(() => {
                  // Ignore unsupported tuning constraints
                });
            }
          }
        }

        // Enumerate devices after permission grant so labels are readable
        void BrowserMultiFormatReader.listVideoInputDevices()
          .then((videoDevices) => {
            if (!cancelled) setDevices(videoDevices);
          })
          .catch(() => {
            // Ignore enumeration failure
          });

        const scheduleNext = (delayMs: number) => {
          if (cancelled) return;
          scanTimerId = window.setTimeout(() => {
            void runTick();
          }, delayMs);
        };

        const runTick = async () => {
          if (cancelled || scanning) return;
          const v = videoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth < 2 || v.videoHeight < 2) {
            scheduleNext(40);
            return;
          }

          scanning = true;
          let detectedCode: string | null = null;

          try {
            // Path A: Hardware-accelerated native BarcodeDetector directly on video frame
            if (nativeDetector) {
              try {
                const hits = await nativeDetector.detect(v);
                const best = hits.find(
                  (h) => typeof h.rawValue === 'string' && h.rawValue.trim().length > 0
                );
                if (best?.rawValue) {
                  detectedCode = best.rawValue.trim();
                }
              } catch {
                // Fall back to ZXing on this frame
              }
            }

            // Path B: Fast cropped-ROI ZXing pass (always when native missing, or every 4th miss as backup)
            const shouldRunZxing = !nativeDetector || (!detectedCode && missCount > 0 && missCount % 4 === 0);
            if (!detectedCode && shouldRunZxing && workCanvasRef.current && fastReaderRef.current && deepReaderRef.current) {
              const canvas = workCanvasRef.current;
              const isDeepTick = missCount > 0 && missCount % 5 === 0;
              if (
                drawCroppedRegion(
                  canvas,
                  v,
                  v.videoWidth,
                  v.videoHeight,
                  isDeepTick ? 0.94 : 0.82,
                  isDeepTick ? 0.78 : 0.52,
                  isDeepTick ? 820 : 640
                )
              ) {
                if (isDeepTick) {
                  detectedCode =
                    decodeCanvasWithReader(canvas, deepReaderRef.current) ||
                    decodeCanvasWithReader(canvas, deepReaderRef.current, {
                      useGlobalBinarizer: true,
                    });
                } else {
                  detectedCode = decodeCanvasWithReader(canvas, fastReaderRef.current);
                }
              }
            }

            if (detectedCode && !cancelled) {
              missCount = 0;
              handleResolvedCode(detectedCode, 'live');
            } else {
              missCount += 1;
            }
          } finally {
            scanning = false;
            scheduleNext(nativeDetector ? 48 : 55);
          }
        };

        void runTick();
      } catch (err) {
        if (cancelled) return;
        const errName = err instanceof DOMException ? err.name : '';
        const msg = err instanceof Error ? err.message : String(err);

        if (errName === 'NotAllowedError' || /Permission|NotAllowed|denied/i.test(msg)) {
          setPermissionState('denied');
          setCameraError(
            'Camera permission was denied. Allow camera access in your browser site settings and click Retry Camera.'
          );
        } else if (
          errName === 'NotFoundError' ||
          errName === 'DevicesNotFoundError' ||
          /NotFound|Requested device not found/i.test(msg)
        ) {
          setCameraError(
            'No camera hardware was detected on this terminal. Use a USB/Bluetooth scanner, scan an image, or enter SKU/EAN below.'
          );
        } else if (errName === 'NotReadableError' || /NotReadable|in use/i.test(msg)) {
          setCameraError(
            'Camera is currently in use by another application or tab. Close the other camera stream and click Retry Camera.'
          );
        } else {
          setCameraError(
            `Unable to start camera (${msg}). You can upload a barcode photo or enter SKU/EAN codes manually.`
          );
        }
        setInitializing(false);
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      if (scanTimerId !== null) window.clearTimeout(scanTimerId);
      stopCurrentStream();
    };
  }, [open, requestedDeviceId, retryCounter]);

  if (!open) return null;

  const ensureDeepEngine = async () => {
    if (!deepReaderRef.current) deepReaderRef.current = createDeepReader();
    if (!nativeDetectorRef.current) {
      nativeDetectorRef.current = await createNativeBarcodeDetector();
    }
    return {
      nativeDetector: nativeDetectorRef.current,
      deepReader: deepReaderRef.current,
    };
  };

  const handleToggleTorch = async () => {
    const track = activeTrackRef.current;
    if (!track || !torchSupported) return;
    const nextTorch = !torchEnabled;
    try {
      await track.applyConstraints({
        advanced: [{ torch: nextTorch } as unknown as MediaTrackConstraintSet],
      });
      setTorchEnabled(nextTorch);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleZoomChange = async (nextZoom: number) => {
    const track = activeTrackRef.current;
    if (!track || !zoomRange) return;
    const clamped = Math.max(zoomRange.min, Math.min(zoomRange.max, nextZoom));
    setZoomLevel(clamped);
    try {
      await track.applyConstraints({
        advanced: [{ zoom: clamped } as unknown as MediaTrackConstraintSet],
      });
    } catch {
      // Ignore zoom constraint errors on devices that reject live updates
    }
  };

  const decodeAndReportStill = async (fullCanvas: HTMLCanvasElement, dataUrl: string) => {
    setCapturingStill(true);
    setCapturePreview({
      dataUrl,
      status: 'scanning',
      message: 'Analyzing captured image...',
    });

    try {
      const { nativeDetector, deepReader } = await ensureDeepEngine();
      const code = await decodeStillCanvasMultiPass(fullCanvas, nativeDetector, deepReader);
      if (!code) {
        triggerLockFlash('error');
        setCapturePreview({
          dataUrl,
          status: 'not_found',
          message: 'No readable barcode detected. Move closer, reduce glare, or try better lighting.',
        });
        return;
      }

      const ok = handleResolvedCode(code, 'still');
      setCapturePreview({
        dataUrl,
        status: ok ? 'matched' : 'not_found',
        code,
        message: ok
          ? `Captured and applied "${code}".`
          : `Read "${code}", but no matching item was added.`,
      });
    } catch {
      setCapturePreview({
        dataUrl,
        status: 'error',
        message: 'Could not decode this image. Please try another photo or enter the code manually.',
      });
    } finally {
      setCapturingStill(false);
    }
  };

  const handleCaptureLiveFrame = async () => {
    const v = videoRef.current;
    if (!v || v.readyState < 2 || v.videoWidth < 2 || v.videoHeight < 2 || capturingStill) return;

    const canvas = document.createElement('canvas');
    const maxDim = 1600;
    const scale = v.videoWidth > maxDim ? maxDim / v.videoWidth : 1;
    canvas.width = Math.max(1, Math.round(v.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(v.videoHeight * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);

    const previewUrl = canvas.toDataURL('image/jpeg', 0.82);
    await decodeAndReportStill(canvas, previewUrl);
  };

  const handleScanImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setCapturingStill(true);
    try {
      const img = await loadImageElement(file);
      const canvas = document.createElement('canvas');
      const maxDim = 1600;
      const longest = Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height);
      const scale = longest > maxDim ? maxDim / longest : 1;
      canvas.width = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
      canvas.height = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const previewUrl = canvas.toDataURL('image/jpeg', 0.82);
      await decodeAndReportStill(canvas, previewUrl);
    } catch {
      setCapturingStill(false);
      setCapturePreview({
        dataUrl: '',
        status: 'error',
        message: 'Could not read that image file. Try a clear JPG or PNG photo of the barcode.',
      });
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualFallback.trim();
    if (!trimmed) return;
    const ok = handleResolvedCode(trimmed, 'manual');
    if (ok) {
      setManualFallback('');
    }
  };

  const canCaptureLive = !cameraError && !initializing;
  const reticleBorderClass =
    lockFlash === 'success'
      ? 'border-emerald-300 shadow-[0_0_0_9999px_rgba(4,11,27,0.34),0_0_24px_rgba(52,211,153,0.75)] scale-[1.02]'
      : lockFlash === 'error'
        ? 'border-rose-400 shadow-[0_0_0_9999px_rgba(4,11,27,0.42),0_0_20px_rgba(251,113,133,0.7)]'
        : 'border-emerald-400/90 shadow-[0_0_0_9999px_rgba(4,11,27,0.42)]';

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#0B1628]/70 p-4">
      <div className="bg-white dark:bg-[#111C2E] border border-[#C0D1E6] dark:border-slate-800 rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/10 dark:border-slate-800 flex items-center justify-between gap-2 bg-gradient-to-r from-[#0F1F38] to-[#1E3352] text-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center bg-[#2563EB] shadow-sm shadow-blue-950/40 text-white w-8 h-8 rounded-xl shrink-0">
              <Camera className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">
                {title || (mode === 'capture' ? 'Scan Product Barcode' : 'Camera Barcode Scanner')}
              </h3>
              <p className="text-[11px] text-blue-100/85 tabular-nums truncate">
                {subtitle ||
                  (mode === 'capture'
                    ? 'Point camera at EAN-13, EAN-8, UPC, Code 128, or QR label'
                    : `EAN-13, UPC, Code 128 & QR · Cart: ${cartItemCount} item(s)`)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {torchSupported && !cameraError && (
              <button
                type="button"
                onClick={() => void handleToggleTorch()}
                className={`inline-flex items-center justify-center p-2 rounded-lg border transition-colors ${
                  torchEnabled
                    ? 'bg-amber-400 border-amber-300 text-[#0F1F38]'
                    : 'bg-white/12 border-white/20 text-white hover:bg-white/22'
                }`}
                title={torchEnabled ? 'Turn off flashlight' : 'Turn on flashlight'}
                aria-label="Toggle camera flashlight"
              >
                <Flashlight className="w-4 h-4" />
              </button>
            )}
            {onToggleSound && (
              <button
                type="button"
                onClick={onToggleSound}
                className="inline-flex items-center justify-center p-2 rounded-lg border border-white/20 bg-white/12 hover:bg-white/22 text-white transition-colors"
                title={soundEnabled ? 'Mute scanner beep' : 'Enable scanner beep'}
                aria-label={soundEnabled ? 'Mute scanner beep' : 'Enable scanner beep'}
              >
                {soundEnabled ? (
                  <Volume2 className="w-4 h-4 text-emerald-300" />
                ) : (
                  <VolumeX className="w-4 h-4 text-slate-300" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => onCloseRef.current()}
              className="inline-flex items-center justify-center p-2 rounded-lg border border-white/20 bg-white/12 hover:bg-white/22 text-white transition-colors"
              aria-label="Close scanner"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Camera Viewport & Capture Controls */}
        <div className="p-4 space-y-3">
          <div className="relative aspect-[4/3] w-full rounded-2xl bg-[#0F1F38] overflow-hidden flex items-center justify-center border border-[#C0D1E6] dark:border-slate-800">
            <video
              ref={videoRef}
              className="w-full h-full object-cover"
              muted
              playsInline
              autoPlay
            />

            {/* Reticle Overlay */}
            {!cameraError && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <div
                  className={`w-[80%] h-[44%] border-2 rounded-xl transition-all duration-150 flex items-center justify-center relative overflow-hidden ${reticleBorderClass}`}
                >
                  <div
                    className={`w-full h-0.5 transition-colors ${
                      lockFlash === 'success'
                        ? 'bg-emerald-300 shadow-[0_0_8px_rgba(52,211,153,0.95)]'
                        : lockFlash === 'error'
                          ? 'bg-rose-400'
                          : 'bg-emerald-400/85 animate-pulse'
                    }`}
                  />
                </div>
                {!initializing && (
                  <p className="mt-2.5 text-[10.5px] font-medium text-white/90 drop-shadow-xs">
                    {lockFlash === 'success'
                      ? 'Barcode detected'
                      : lockFlash === 'error'
                        ? 'Not recognized — hold steady or tap Capture'
                        : 'Align barcode inside frame'}
                  </p>
                )}
              </div>
            )}

            {/* Quick Live Engine Label */}
            {engineLabel && !cameraError && !initializing && (
              <span className="pointer-events-none absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-[#0F1F38]/75 text-[10px] font-semibold text-emerald-200 border border-white/15">
                {engineLabel === 'native' ? 'Fast Scan' : 'Smart Scan'}
              </span>
            )}

            {initializing && !cameraError && (
              <div className="absolute inset-0 bg-[#0F1F38]/82 flex flex-col items-center justify-center text-white gap-2 px-4 text-center">
                <RefreshCw className="w-5 h-5 animate-spin text-emerald-400" />
                <span className="text-xs font-medium">
                  {permissionState === 'prompt'
                    ? 'Waiting for camera permission prompt...'
                    : 'Starting camera feed...'}
                </span>
              </div>
            )}

            {cameraError && (
              <div className="absolute inset-0 bg-[#0F1F38] p-6 flex flex-col items-center justify-center text-center gap-3">
                <AlertCircle className="w-7 h-7 text-amber-400" />
                <p className="text-xs text-slate-200 leading-relaxed max-w-sm">{cameraError}</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRetryCounter((c) => c + 1)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry Camera
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs font-medium transition-colors"
                  >
                    <ImageUp className="w-3.5 h-3.5" />
                    Upload Photo
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Hardware Zoom Control (shown only on cameras that support optical/digital zoom) */}
          {zoomRange && !cameraError && (
            <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-[#F2F7FD] dark:bg-slate-900/50 border border-[#C4D3E6] dark:border-slate-800">
              <ZoomIn className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
              <span className="text-[11px] font-semibold text-[#334155] dark:text-slate-300 w-9 tabular-nums shrink-0">
                {zoomLevel.toFixed(1)}x
              </span>
              <input
                type="range"
                min={zoomRange.min}
                max={zoomRange.max}
                step={zoomRange.step}
                value={zoomLevel}
                onChange={(e) => void handleZoomChange(Number(e.target.value))}
                aria-label="Camera zoom level"
                className="flex-1 accent-[#2563EB] cursor-pointer"
              />
            </div>
          )}

          {/* Controls & Capture Section */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            {!singleScan ? (
              <label className="inline-flex items-center gap-2 text-[#1E3352] dark:text-slate-300 font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={continuousMode}
                  onChange={(e) => setContinuousMode(e.target.checked)}
                  className="rounded border-[#C4D3E6] dark:border-slate-600 text-[#2563EB] accent-[#2563EB]"
                />
                <span>Continuous multi-item scan</span>
              </label>
            ) : (
              <span className="text-[11px] text-slate-600 dark:text-slate-400">
                Auto-fills as soon as a barcode is detected
              </span>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handleScanImageFile(e)}
                className="hidden"
              />
              {canCaptureLive && (
                <button
                  type="button"
                  disabled={capturingStill}
                  onClick={() => void handleCaptureLiveFrame()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-white font-semibold transition-colors whitespace-nowrap shrink-0 px-2.5 py-1.5 text-xs shadow-xs disabled:opacity-55"
                  title="Freeze and deeply analyze the current camera frame"
                >
                  {capturingStill ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Aperture className="w-3.5 h-3.5" />
                  )}
                  Capture
                </button>
              )}
              <button
                type="button"
                disabled={capturingStill}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#C4D3E6] dark:border-slate-700 bg-[#F2F7FD] dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#E6F0FD] dark:hover:bg-slate-800 text-[#1E3352] dark:text-slate-200 font-semibold transition-colors whitespace-nowrap shrink-0 px-2.5 py-1.5 text-xs disabled:opacity-55"
                title="Decode a barcode from a saved photo"
              >
                <ImageUp className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                Upload Photo
              </button>

              {devices.length > 1 && (
                <select
                  value={requestedDeviceId || activeDeviceId}
                  onChange={(e) => setRequestedDeviceId(e.target.value)}
                  aria-label="Select camera device"
                  className="px-2.5 py-1.5 border border-[#C4D3E6] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-xs font-medium text-[#0F172A] dark:text-slate-200 max-w-[165px] focus:outline-none focus:border-[#2563EB]"
                >
                  {devices.map((d, idx) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Camera ${idx + 1}`}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* Captured Frame / Photo Analysis Preview */}
          {capturePreview && (
            <div
              className={`rounded-xl p-2 border flex items-center gap-2.5 text-xs ${
                capturePreview.status === 'matched'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                  : capturePreview.status === 'scanning'
                    ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200'
                    : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
              }`}
            >
              {capturePreview.dataUrl ? (
                <img
                  src={capturePreview.dataUrl}
                  alt="Captured barcode frame"
                  className="w-12 h-9 object-cover rounded-lg border border-black/10 shrink-0"
                />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
              )}
              <div className="min-w-0 flex-1">
                <p className="font-semibold flex items-center gap-1.5">
                  {capturePreview.status === 'scanning' && (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                  )}
                  {capturePreview.status === 'matched' && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  )}
                  {(capturePreview.status === 'not_found' || capturePreview.status === 'error') && (
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  )}
                  <span className="truncate">
                    {capturePreview.code ? `Code: ${capturePreview.code}` : 'Capture Result'}
                  </span>
                </p>
                <p className="text-[11px] opacity-90 truncate">{capturePreview.message}</p>
              </div>
              <button
                type="button"
                onClick={() => setCapturePreview(null)}
                aria-label="Clear capture preview"
                className="p-1 rounded-md hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Live Last Scan Status */}
          {lastScan && (
            <div
              className={`rounded-xl px-3 py-2 border text-xs flex items-center gap-2 ${
                lastScan.status === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
              }`}
            >
              {lastScan.status === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              )}
              <div className="min-w-0 flex-1 truncate">
                <span className="font-mono font-semibold mr-1.5">[{lastScan.code}]</span>
                <span>{lastScan.message}</span>
              </div>
            </div>
          )}

          {/* Fallback manual SKU / EAN entry inside modal */}
          <form onSubmit={handleManualSubmit} className="flex items-center gap-2 pt-1">
            <div className="relative flex-1">
              <ScanLine className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={manualFallback}
                onChange={(e) => setManualFallback(e.target.value)}
                placeholder={
                  mode === 'capture'
                    ? 'Or type / paste barcode number...'
                    : 'Type EAN, SKU, or 3*code...'
                }
                className="w-full pl-9 pr-3 py-2 text-xs font-mono border border-[#C4D3E6] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
              />
            </div>
            <button
              type="submit"
              className="px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition-colors"
            >
              {mode === 'capture' ? 'Use Code' : 'Add'}
            </button>
            <button
              type="button"
              onClick={() => onCloseRef.current()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#C4D3E6] dark:border-slate-700 bg-[#F2F7FD] dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#E6F0FD] dark:hover:bg-slate-800 text-[#1E3352] dark:text-slate-200 font-semibold transition-colors whitespace-nowrap shrink-0 px-3.5 py-2 text-xs"
            >
              Done
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
