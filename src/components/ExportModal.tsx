import { useEffect, useState } from 'react';
import { Download, Film, X, CheckCircle2, AlertCircle, Loader2, Share2 } from 'lucide-react';
import type { ExportResolution, ReplayConfig, TimeBudgetInfo, TrackData } from '../types/trail';
import type { ExportProgressInfo, ExportResult } from './ReplayStage';

function isIosBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

interface ExportModalProps {
  isOpen: boolean;
  track: TrackData;
  config: ReplayConfig;
  budget: TimeBudgetInfo;
  effectiveTotalSec: number;
  isExporting: boolean;
  exportProgress: ExportProgressInfo | null;
  exportResult: ExportResult | null;
  exportError: string | null;
  onResolutionChange: (res: ExportResolution) => void;
  onStartExport: () => void;
  onCancelExport: () => void;
  onClose: () => void;
}

export function ExportModal({
  isOpen,
  track,
  config,
  budget,
  effectiveTotalSec,
  isExporting,
  exportProgress,
  exportResult,
  exportError,
  onResolutionChange,
  onStartExport,
  onCancelExport,
  onClose,
}: ExportModalProps) {
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const [videoCanPlay, setVideoCanPlay] = useState(false);
  const [videoPreviewUnavailable, setVideoPreviewUnavailable] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);

  const buildFileName = () => {
    const safeName = track.name.replace(/[^\w\u4e00-\u9fff-]+/g, '_').slice(0, 40) || 'trail_3d';
    const ext = exportResult?.extension ?? 'mp4';
    return `${safeName}_3d_replay_${config.exportResolution}.${ext}`;
  };

  useEffect(() => {
    setVideoCanPlay(false);
    setVideoPreviewUnavailable(false);
    setCanNativeShare(false);

    if (!exportResult) {
      setPreviewVideoUrl(null);
      return;
    }

    const url = URL.createObjectURL(exportResult.blob);
    setPreviewVideoUrl(url);

    // Check if native file sharing (e.g. iOS Share Sheet -> Save Video to Photos) is available
    try {
      const shareFile = new File([exportResult.blob], buildFileName(), {
        type: exportResult.mimeType || 'video/mp4',
      });
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [shareFile] })
      ) {
        setCanNativeShare(true);
      }
    } catch {
      setCanNativeShare(false);
    }

    return () => {
      URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exportResult]);

  // iOS Safari AVPlayer often refuses to play in-memory blob: MP4 URLs and displays a broken play button.
  // If metadata does not load quickly on iOS, replace the broken player with a clear guidance card.
  useEffect(() => {
    if (!previewVideoUrl || videoCanPlay || videoPreviewUnavailable || !isIosBrowser()) {
      return;
    }
    const timer = window.setTimeout(() => {
      setVideoPreviewUnavailable(true);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [previewVideoUrl, videoCanPlay, videoPreviewUnavailable]);

  if (!isOpen) return null;

  const triggerDownload = () => {
    if (!exportResult || !previewVideoUrl) return;
    const a = document.createElement('a');
    a.href = previewVideoUrl;
    a.download = buildFileName();
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const triggerNativeShare = async () => {
    if (!exportResult) return;
    try {
      const shareFile = new File([exportResult.blob], buildFileName(), {
        type: exportResult.mimeType || 'video/mp4',
      });
      await navigator.share({
        files: [shareFile],
        title: track.name,
      });
    } catch {
      // User cancelled share sheet
    }
  };

  const fileSizeMb = exportResult
    ? (exportResult.blob.size / (1024 * 1024)).toFixed(1)
    : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#161B20] border border-[#262E36] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#262E36]">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-amber-500" />
            <h2 id="export-modal-title" className="text-sm font-semibold text-[#E6EDF3]">
              輸出 9:16 直式 3D 軌跡影片
            </h2>
          </div>
          {!isExporting && (
            <button
              type="button"
              onClick={onClose}
              aria-label="關閉視窗"
              className="p-1 text-[#8B9AA8] hover:text-[#E6EDF3] rounded-md transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 space-y-5">
          {/* State 1: Ready to Configure & Start */}
          {!isExporting && !exportResult && (
            <>
              <div className="space-y-2.5">
                <div className="text-xs text-[#94A3B8]">選擇輸出畫質</div>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onResolutionChange('720p')}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      config.exportResolution === '720p'
                        ? 'bg-amber-500/10 border-amber-500 text-[#F8FAFC]'
                        : 'bg-[#12161B] border-[#262E36] text-[#94A3B8] hover:border-[#3E4A56]'
                    }`}
                  >
                    <div className="text-sm font-semibold font-mono tabular-nums">720 × 1280</div>
                    <div className="text-[11px] text-[#8B9AA8] mt-0.5">
                      標準高畫質 · 錄製流暢快速
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onResolutionChange('1080p')}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      config.exportResolution === '1080p'
                        ? 'bg-amber-500/10 border-amber-500 text-[#F8FAFC]'
                        : 'bg-[#12161B] border-[#262E36] text-[#94A3B8] hover:border-[#3E4A56]'
                    }`}
                  >
                    <div className="text-sm font-semibold font-mono tabular-nums">1080 × 1920</div>
                    <div className="text-[11px] text-[#8B9AA8] mt-0.5">
                      Full HD · 適合 Reels / Shorts
                    </div>
                  </button>
                </div>
              </div>

              {/* Unboxed Clean Summary */}
              <div className="p-3.5 rounded-xl bg-[#12161B] border border-[#262E36] space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[#8B9AA8]">路線名稱</span>
                  <span className="font-medium text-[#E6EDF3] truncate max-w-[220px]">
                    {track.name}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#8B9AA8]">影片規格</span>
                  <span className="font-mono tabular-nums text-[#E6EDF3]">
                    9:16 · 30 fps · 約 {Math.round(effectiveTotalSec)} 秒
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#8B9AA8]">包含照片 / 環繞角度</span>
                  <span className="font-mono tabular-nums text-[#E6EDF3]">
                    {budget.includedPhotoCount} 張 · {Math.round(config.orbitTurns * 360)}°
                  </span>
                </div>
              </div>

              <p className="text-xs text-[#7D8C9C] leading-relaxed">
                採用逐幀精準算圖（WebCodecs H.264 MP4），每一幀皆等待 3D 地圖完整繪製後才寫入固定 30 fps 時間碼，確保成品流暢不卡頓。
              </p>

              {exportError && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{exportError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-[#94A3B8] hover:text-[#E6EDF3] transition-colors cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={onStartExport}
                  className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-[#0E1114] bg-amber-500 hover:bg-amber-400 rounded-lg transition-colors cursor-pointer"
                >
                  <Film className="w-3.5 h-3.5" />
                  開始錄製輸出
                </button>
              </div>
            </>
          )}

          {/* State 2: Active Recording Progress */}
          {isExporting && (
            <div className="py-4 space-y-5">
              <div className="flex items-center gap-3">
                <Loader2 className="w-5 h-5 text-amber-500 animate-spin shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-[#E6EDF3]">
                    {exportProgress?.phase === 'warming'
                      ? '正在預載沿途 3D 地形圖磚'
                      : exportProgress?.phase === 'finalizing'
                        ? '正在封裝影片檔案'
                        : '正在錄製 3D 軌跡影片'}
                  </div>
                  <div className="text-xs text-[#8B9AA8] mt-0.5 truncate">
                    {exportProgress?.detail || '準備畫布與鏡頭中…'}
                  </div>
                </div>
                <span className="text-sm font-mono tabular-nums font-semibold text-amber-400">
                  {Math.round((exportProgress?.progress ?? 0) * 100)}%
                </span>
              </div>

              <div className="w-full h-2.5 rounded-full bg-[#0E1114] overflow-hidden">
                <div
                  className="h-full bg-amber-500 transition-all duration-150"
                  style={{
                    width: `${Math.max(4, Math.round((exportProgress?.progress ?? 0) * 100))}%`,
                  }}
                />
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-xs text-[#64748B]">請勿切換或縮小瀏覽器分頁</span>
                <button
                  type="button"
                  onClick={onCancelExport}
                  className="px-3.5 py-1.5 text-xs font-medium text-red-300 bg-red-500/10 border border-red-500/30 hover:bg-red-500/20 rounded-lg transition-colors cursor-pointer"
                >
                  取消錄製
                </button>
              </div>
            </div>
          )}

          {/* State 3: Completed Export Preview & Download */}
          {!isExporting && exportResult && (
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 text-emerald-400">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-[#E6EDF3]">影片已成功產出並開始下載</div>
                  <div className="text-xs font-mono tabular-nums text-[#8B9AA8]">
                    {config.exportResolution} · {exportResult.extension.toUpperCase()} · {fileSizeMb} MB
                  </div>
                </div>
              </div>

              {previewVideoUrl && !videoPreviewUnavailable ? (
                <div className="flex justify-center bg-[#0E1114] rounded-xl p-2 border border-[#262E36]">
                  <video
                    src={previewVideoUrl}
                    controls
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={() => setVideoCanPlay(true)}
                    onCanPlay={() => setVideoCanPlay(true)}
                    onError={() => setVideoPreviewUnavailable(true)}
                    className="max-h-[320px] rounded-lg aspect-[9/16] bg-black"
                  />
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-[#0E1114] border border-[#262E36] text-xs text-[#94A3B8] leading-relaxed">
                  影片檔案已完整產生。iPhone Safari 內建播放器不支援直接預覽網頁暫存的 MP4，請點下方「分享 / 存到相簿」或開啟已下載的檔案即可正常播放。
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 text-xs font-medium text-[#94A3B8] hover:text-[#E6EDF3] transition-colors cursor-pointer"
                >
                  返回編輯
                </button>
                {canNativeShare && (
                  <button
                    type="button"
                    onClick={() => void triggerNativeShare()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#E6EDF3] bg-[#1C232A] hover:bg-[#26303A] border border-[#34404C] rounded-lg transition-colors cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    分享 / 存到相簿
                  </button>
                )}
                <button
                  type="button"
                  onClick={triggerDownload}
                  className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-[#0E1114] bg-amber-500 hover:bg-amber-400 rounded-lg transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  重新下載影片
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
