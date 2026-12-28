import React, { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Flashlight,
  ImageUp,
  RefreshCw,
  ScanLine,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

export interface ScanFeedbackState {
  status: 'success' | 'error';
  code: string;
  message: string;
  timestamp: number;
}

type CameraPermissionState = 'checking' | 'granted' | 'prompt' | 'denied' | 'unsupported';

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

const SUPPORTED_FORMATS = [
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.CODE_93,
  BarcodeFormat.ITF,
  BarcodeFormat.CODABAR,
  BarcodeFormat.QR_CODE,
  BarcodeFormat.DATA_MATRIX,
];

function createBarcodeReader(): BrowserMultiFormatReader {
  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, SUPPORTED_FORMATS);
  hints.set(DecodeHintType.TRY_HARDER, true);

  return new BrowserMultiFormatReader(hints, {
    delayBetweenScanAttempts: 160,
    delayBetweenScanSuccess: 600,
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
  const controlsRef = useRef<IScannerControls | null>(null);
  const activeTrackRef = useRef<MediaStreamTrack | null>(null);

  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [requestedDeviceId, setRequestedDeviceId] = useState<string>('');
  const [activeDeviceId, setActiveDeviceId] = useState<string>('');
  const [continuousMode, setContinuousMode] = useState(!singleScan && mode === 'pos');
  const continuousRef = useRef(continuousMode);
  continuousRef.current = continuousMode;

  useEffect(() => {
    if (open) {
      setContinuousMode(!singleScan && mode === 'pos');
      setManualFallback('');
      setImageError(null);
    }
  }, [open, singleScan, mode]);

  const [permissionState, setPermissionState] = useState<CameraPermissionState>('checking');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [initializing, setInitializing] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [retryCounter, setRetryCounter] = useState(0);

  const [manualFallback, setManualFallback] = useState('');
  const [imageError, setImageError] = useState<string | null>(null);

  const lastTriggerRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });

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

  useEffect(() => {
    const stopCurrentStream = () => {
      try {
        controlsRef.current?.stop();
      } catch {
        // Ignore cleanup errors
      }
      controlsRef.current = null;
      activeTrackRef.current = null;
      setTorchSupported(false);
      setTorchEnabled(false);

      if (videoRef.current?.srcObject) {
        const stream = videoRef.current.srcObject as MediaStream;
        stream.getTracks().forEach((t) => t.stop());
        videoRef.current.srcObject = null;
      }
    };

    if (!open) {
      stopCurrentStream();
      return;
    }

    let cancelled = false;
    setCameraError(null);
    setImageError(null);
    setInitializing(true);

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
        const reader = createBarcodeReader();
        const videoEl = videoRef.current;
        if (!videoEl) {
          setInitializing(false);
          return;
        }

        const handleDecode = (rawText: string) => {
          const code = rawText.trim();
          if (!code) return;
          const now = Date.now();
          if (
            lastTriggerRef.current.code === code &&
            now - lastTriggerRef.current.at < 1500
          ) {
            return;
          }
          lastTriggerRef.current = { code, at: now };

          const added = onDetectedRef.current(code);
          if (added && !continuousRef.current) {
            stopCurrentStream();
            onCloseRef.current();
          }
        };

        const constraints: MediaStreamConstraints = {
          audio: false,
          video: requestedDeviceId
            ? {
                deviceId: { exact: requestedDeviceId },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              }
            : {
                facingMode: { ideal: 'environment' },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
        };

        const controls = await reader.decodeFromConstraints(
          constraints,
          videoEl,
          (result) => {
            if (result) {
              handleDecode(result.getText());
            }
          }
        );

        if (cancelled) {
          controls.stop();
          return;
        }

        controlsRef.current = controls;
        setPermissionState('granted');

        // Inspect active track capabilities (deviceId + torch support) without restarting effect
        const stream = videoEl.srcObject as MediaStream | null;
        const track = stream?.getVideoTracks()[0] || null;
        activeTrackRef.current = track;
        if (track) {
          const settings = track.getSettings();
          if (settings.deviceId) {
            setActiveDeviceId(settings.deviceId);
          }
          const caps =
            typeof track.getCapabilities === 'function'
              ? (track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean })
              : null;
          setTorchSupported(Boolean(caps?.torch));
        }

        // Enumerate devices after permission is granted so human-readable labels appear
        try {
          const videoDevices = await BrowserMultiFormatReader.listVideoInputDevices();
          if (!cancelled) {
            setDevices(videoDevices);
          }
        } catch {
          // Ignore enumeration failure when stream itself succeeded
        }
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
      } finally {
        if (!cancelled) setInitializing(false);
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      stopCurrentStream();
    };
  }, [open, requestedDeviceId, retryCounter]);

  if (!open) return null;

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

  const handleScanImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImageError(null);
    const objectUrl = URL.createObjectURL(file);
    try {
      const reader = createBarcodeReader();
      const result = await reader.decodeFromImageUrl(objectUrl);
      const code = result.getText().trim();
      if (code) {
        const added = onDetectedRef.current(code);
        if (added && !continuousRef.current) {
          onCloseRef.current();
        }
      }
    } catch {
      setImageError('No readable EAN, UPC, Code 128, or QR barcode detected in that image.');
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualFallback.trim();
    if (!trimmed) return;
    const ok = onDetectedRef.current(trimmed);
    if (ok) {
      setManualFallback('');
      if (!continuousRef.current) {
        onCloseRef.current();
      }
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#14243A]/65 p-4">
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between bg-[#F8FAFC] dark:bg-slate-900/60">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                {title || (mode === 'capture' ? 'Scan Product Barcode' : 'Camera Barcode Scanner')}
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                {subtitle ||
                  (mode === 'capture'
                    ? 'Point camera at EAN-13, EAN-8, UPC, Code 128, or QR label'
                    : `EAN-13, EAN-8, UPC, Code 128 SKU & QR · Cart: ${cartItemCount} item(s)`)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {torchSupported && !cameraError && (
              <button
                type="button"
                onClick={() => void handleToggleTorch()}
                className={`p-2 rounded-xl border transition-colors ${
 torchEnabled
 ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300'
 : 'inline-flex items-center justify-center gap-1.5 border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0'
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
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-2"
                title={soundEnabled ? 'Mute scanner beep' : 'Enable scanner beep'}
                aria-label={soundEnabled ? 'Mute scanner beep' : 'Enable scanner beep'}
              >
                {soundEnabled ? (
                  <Volume2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <VolumeX className="w-4 h-4" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => onCloseRef.current()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-2"
              aria-label="Close scanner"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Camera Viewport */}
        <div className="p-4 space-y-3">
          <div className="relative aspect-[4/3] w-full rounded-2xl bg-[#14243A] overflow-hidden flex items-center justify-center border border-[#E2E8F0] dark:border-slate-800">
            <video
              ref={videoRef}
              className="w-full h-full object-cover"
              muted
              playsInline
              autoPlay
            />

            {/* Reticle Overlay */}
            {!cameraError && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-3/4 h-2/5 border-2 border-emerald-400/90 rounded-xl shadow-[0_0_0_9999px_rgba(4,11,27,0.42)] flex items-center justify-center">
                  <div className="w-full h-0.5 bg-emerald-400/80" />
                </div>
              </div>
            )}

            {initializing && !cameraError && (
              <div className="absolute inset-0 bg-[#14243A]/80 flex flex-col items-center justify-center text-white gap-2 px-4 text-center">
                <RefreshCw className="w-5 h-5 animate-spin text-emerald-400" />
                <span className="text-xs font-medium">
                  {permissionState === 'prompt'
                    ? 'Waiting for camera permission prompt...'
                    : 'Starting camera feed...'}
                </span>
              </div>
            )}

            {cameraError && (
              <div className="absolute inset-0 bg-[#14243A] p-6 flex flex-col items-center justify-center text-center gap-3">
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
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-medium transition-colors"
                  >
                    <ImageUp className="w-3.5 h-3.5" />
                    Scan Image
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            {!singleScan && mode === 'pos' ? (
              <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={continuousMode}
                  onChange={(e) => setContinuousMode(e.target.checked)}
                  className="rounded border-[#E2E8F0] dark:border-slate-600 text-[#2563EB] accent-[#2563EB]"
                />
                <span>Continuous multi-item scan</span>
              </label>
            ) : (
              <span className="text-[11px] text-slate-600 dark:text-slate-400">
                Auto-fills barcode as soon as a code is detected
              </span>
            )}

            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handleScanImageFile(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1.5 text-xs"
                title="Decode a barcode from an image file"
              >
                <ImageUp className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                Scan Image
              </button>

              {devices.length > 1 && (
                <select
                  value={requestedDeviceId || activeDeviceId}
                  onChange={(e) => setRequestedDeviceId(e.target.value)}
                  aria-label="Select camera device"
                  className="px-2.5 py-1.5 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-xs text-[#0F172A] dark:text-slate-200 max-w-[180px] focus:outline-none focus:border-[#2563EB]"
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

          {imageError && (
            <div className="rounded-xl px-3 py-2 border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>{imageError}</span>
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
                className="w-full pl-9 pr-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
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
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3.5 py-2 text-xs"
            >
              Done
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
