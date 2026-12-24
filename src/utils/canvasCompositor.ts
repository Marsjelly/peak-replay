import type {
  LandmarkItem,
  ReplayConfig,
  TimelineFrameState,
  TrackData,
} from '../types/trail';
import { formatTimestamp } from './timelineEngine';

export interface ProjectedLandmark {
  landmark: LandmarkItem;
  x: number; // normalized 0..1 in map viewport
  y: number; // normalized 0..1 in map viewport
}

export interface OverlayRenderInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  track: TrackData;
  frame: TimelineFrameState;
  config: ReplayConfig;
  projectedLandmarks: ProjectedLandmark[];
  hikerScreenPos: { x: number; y: number } | null; // normalized 0..1
  activePhotoScreenPos: { x: number; y: number } | null; // normalized 0..1
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawPeakIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - size * 0.65);
  ctx.lineTo(cx + size * 0.68, cy + size * 0.5);
  ctx.lineTo(cx - size * 0.68, cy + size * 0.5);
  ctx.closePath();
  ctx.fill();
}

function drawHutIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - size * 0.65);
  ctx.lineTo(cx + size * 0.65, cy - size * 0.05);
  ctx.lineTo(cx + size * 0.45, cy - size * 0.05);
  ctx.lineTo(cx + size * 0.45, cy + size * 0.55);
  ctx.lineTo(cx - size * 0.45, cy + size * 0.55);
  ctx.lineTo(cx - size * 0.45, cy - size * 0.05);
  ctx.lineTo(cx - size * 0.65, cy - size * 0.05);
  ctx.closePath();
  ctx.fill();
}

/**
 * Draws landmarks, HUD telemetry, and centered photo card onto a 2D canvas.
 * Shared identically between the live preview overlay and the final 9:16 video recorder.
 */
export function drawVideoOverlays({
  ctx,
  width,
  height,
  track,
  frame,
  config,
  projectedLandmarks,
  hikerScreenPos,
  activePhotoScreenPos,
}: OverlayRenderInput): void {
  const s = width / 720; // Scale factor relative to 720x1280 portrait baseline
  const sansFont = '"Plus Jakarta Sans", "Noto Sans TC", system-ui, sans-serif';
  const monoFont = '"JetBrains Mono", ui-monospace, monospace';

  ctx.save();

  // 1. Mountain / Hut Landmarks with collision-avoidance
  if (config.showLandmarks && projectedLandmarks.length > 0) {
    const dimFactor = frame.activePhoto ? 1 - frame.activePhoto.opacity * 0.65 : 1;
    const occupied: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];

    // Keep landmarks out of top and bottom HUD zones
    const minY = height * 0.14;
    const maxY = height * 0.84;
    const minX = width * 0.06;
    const maxX = width * 0.94;

    ctx.save();
    ctx.globalAlpha = dimFactor;

    for (const item of projectedLandmarks) {
      const px = item.x * width;
      const py = item.y * height;

      if (px < minX || px > maxX || py < minY || py > maxY) continue;

      const labelText = item.landmark.name;
      const eleText = item.landmark.ele ? `${item.landmark.ele.toLocaleString()}m` : '';

      ctx.font = `600 ${Math.round(19 * s)}px ${sansFont}`;
      const nameW = ctx.measureText(labelText).width;
      ctx.font = `400 ${Math.round(15 * s)}px ${monoFont}`;
      const eleW = eleText ? ctx.measureText(eleText).width + 10 * s : 0;

      const iconArea = 24 * s;
      const padX = 12 * s;
      const boxW = iconArea + nameW + eleW + padX * 2;
      const boxH = 34 * s;
      const pinH = 20 * s;

      let bx = px - boxW / 2;
      bx = Math.max(16 * s, Math.min(width - 16 * s - boxW, bx));
      const by = py - pinH - boxH;

      if (by < minY) continue;

      // Reject overlapping boxes so labels stay crisp and legible
      const collides = occupied.some(
        (r) => !(bx + boxW + 8 * s < r.x1 || bx > r.x2 + 8 * s || by + boxH + 6 * s < r.y1 || by > r.y2 + 6 * s)
      );
      if (collides) continue;

      occupied.push({ x1: bx, y1: by, x2: bx + boxW, y2: by + boxH });

      // Leader stem from summit point up to label box
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = Math.max(1.5, 2 * s);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px, by + boxH);
      ctx.stroke();

      // Anchor dot on terrain
      ctx.fillStyle = item.landmark.category === 'hut' ? '#38BDF8' : '#F59E0B';
      ctx.beginPath();
      ctx.arc(px, py, 4.5 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(1.2, 1.5 * s);
      ctx.stroke();

      // Clean dark frosted label backing
      ctx.fillStyle = 'rgba(12, 17, 23, 0.78)';
      drawRoundedRect(ctx, bx, by, boxW, boxH, 7 * s);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = Math.max(1, 1 * s);
      ctx.stroke();

      // Category glyph
      const iconCx = bx + padX + 7 * s;
      const iconCy = by + boxH / 2;
      if (item.landmark.category === 'hut') {
        ctx.fillStyle = '#38BDF8';
        drawHutIcon(ctx, iconCx, iconCy, 11 * s);
      } else if (item.landmark.category === 'peak') {
        ctx.fillStyle = '#F59E0B';
        drawPeakIcon(ctx, iconCx, iconCy, 11 * s);
      } else {
        ctx.fillStyle = '#CBD5E1';
        ctx.beginPath();
        ctx.arc(iconCx, iconCy, 4 * s, 0, Math.PI * 2);
        ctx.fill();
      }

      // Landmark name
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#F8FAFC';
      ctx.font = `600 ${Math.round(19 * s)}px ${sansFont}`;
      ctx.fillText(labelText, bx + padX + iconArea - 2 * s, by + boxH / 2 + 1 * s);

      // Elevation readout
      if (eleText) {
        ctx.fillStyle = '#94A3B8';
        ctx.font = `400 ${Math.round(15 * s)}px ${monoFont}`;
        ctx.fillText(eleText, bx + padX + iconArea + nameW + 8 * s, by + boxH / 2 + 1 * s);
      }
    }
    ctx.restore();
  }

  // 1b. Moving Hiker Marker Dot (drawn in 2D overlay for zero worker lag and exact frame sync)
  if (hikerScreenPos) {
    const hx = hikerScreenPos.x * width;
    const hy = hikerScreenPos.y * height;

    ctx.save();
    // Outer soft amber halo
    ctx.fillStyle = 'rgba(245, 158, 11, 0.32)';
    ctx.beginPath();
    ctx.arc(hx, hy, 22 * s, 0, Math.PI * 2);
    ctx.fill();

    // Crisp white border ring
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(hx, hy, 12.5 * s, 0, Math.PI * 2);
    ctx.fill();

    // Core amber dot
    ctx.fillStyle = '#F59E0B';
    ctx.beginPath();
    ctx.arc(hx, hy, 9 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 2. Active Photo Location Ripple on 3D Terrain
  if (frame.activePhoto && activePhotoScreenPos) {
    const rx = activePhotoScreenPos.x * width;
    const ry = activePhotoScreenPos.y * height;
    const pulseT = (frame.activePhoto.localTimeSec % 1.2) / 1.2;
    const radius = (12 + pulseT * 42) * s;
    const ringAlpha = (1 - pulseT) * frame.activePhoto.opacity * 0.85;

    ctx.save();
    ctx.strokeStyle = `rgba(245, 158, 11, ${ringAlpha.toFixed(3)})`;
    ctx.lineWidth = 3 * s;
    ctx.beginPath();
    ctx.arc(rx, ry, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 3. Top HUD Scrim + Route Title & Live Timestamp
  if (config.showTitleHud) {
    const topGrad = ctx.createLinearGradient(0, 0, 0, height * 0.19);
    topGrad.addColorStop(0, 'rgba(8, 11, 15, 0.82)');
    topGrad.addColorStop(0.6, 'rgba(8, 11, 15, 0.36)');
    topGrad.addColorStop(1, 'rgba(8, 11, 15, 0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, width, height * 0.19);

    const padX = 36 * s;
    const topY = 46 * s;
    const { dateStr, timeStr } = formatTimestamp(frame.point.timeMs);

    ctx.textBaseline = 'top';
    ctx.fillStyle = '#F8FAFC';
    ctx.font = `700 ${Math.round(34 * s)}px ${sansFont}`;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 12 * s;
    ctx.fillText(track.name, padX, topY, width - padX * 2);

    ctx.shadowBlur = 6 * s;
    ctx.fillStyle = '#CBD5E1';
    ctx.font = `400 ${Math.round(20 * s)}px ${monoFont}`;
    const liveEle = `${Math.round(frame.point.ele).toLocaleString()} m`;
    const metaLine = `${dateStr}  ·  ${timeStr}  ·  ${liveEle}`;
    ctx.fillText(metaLine, padX, topY + 46 * s);
    ctx.shadowBlur = 0;
  }

  // 4. Bottom HUD Scrim + Cumulative Distance & Elevation Gain
  if (config.showStatsHud) {
    const botH = height * 0.18;
    const botGrad = ctx.createLinearGradient(0, height - botH, 0, height);
    botGrad.addColorStop(0, 'rgba(8, 11, 15, 0)');
    botGrad.addColorStop(0.45, 'rgba(8, 11, 15, 0.52)');
    botGrad.addColorStop(1, 'rgba(8, 11, 15, 0.88)');
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, height - botH, width, botH);

    const padX = 36 * s;
    const baseY = height - 48 * s;

    // Hairline subtle divider above metrics
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = Math.max(1, 1.2 * s);
    ctx.beginPath();
    ctx.moveTo(padX, baseY - 68 * s);
    ctx.lineTo(width - padX, baseY - 68 * s);
    ctx.stroke();

    // Metric 1: Cumulative Distance
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#94A3B8';
    ctx.font = `400 ${Math.round(16 * s)}px ${sansFont}`;
    ctx.fillText('累計距離', padX, baseY - 40 * s);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = `600 ${Math.round(32 * s)}px ${monoFont}`;
    const distVal = `${frame.point.distKm.toFixed(1)}`;
    ctx.fillText(distVal, padX, baseY);
    const distW = ctx.measureText(distVal).width;

    ctx.fillStyle = '#94A3B8';
    ctx.font = `400 ${Math.round(18 * s)}px ${monoFont}`;
    ctx.fillText(' km', padX + distW + 2 * s, baseY);

    // Metric 2: Total Elevation Gain
    const col2X = padX + 240 * s;
    ctx.fillStyle = '#94A3B8';
    ctx.font = `400 ${Math.round(16 * s)}px ${sansFont}`;
    ctx.fillText('累計爬升', col2X, baseY - 40 * s);

    ctx.fillStyle = '#F59E0B';
    ctx.font = `600 ${Math.round(32 * s)}px ${monoFont}`;
    const gainVal = `+${Math.round(frame.point.elevGainM).toLocaleString()}`;
    ctx.fillText(gainVal, col2X, baseY);
    const gainW = ctx.measureText(gainVal).width;

    ctx.fillStyle = '#94A3B8';
    ctx.font = `400 ${Math.round(18 * s)}px ${monoFont}`;
    ctx.fillText(' m', col2X + gainW + 2 * s, baseY);

    // Right-aligned live progress percentage
    ctx.textAlign = 'right';
    ctx.fillStyle = '#94A3B8';
    ctx.font = `400 ${Math.round(16 * s)}px ${sansFont}`;
    ctx.fillText('路線進度', width - padX, baseY - 40 * s);

    ctx.fillStyle = '#E2E8F0';
    ctx.font = `600 ${Math.round(26 * s)}px ${monoFont}`;
    ctx.fillText(`${Math.round(frame.trackProgress * 100)}%`, width - padX, baseY);
    ctx.textAlign = 'left';

    // Razor-thin route progress bar along the bottom margin
    const barY = height - 18 * s;
    const barW = width - padX * 2;
    const barH = 4 * s;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    drawRoundedRect(ctx, padX, barY, barW, barH, 2 * s);
    ctx.fill();

    ctx.fillStyle = '#F59E0B';
    drawRoundedRect(ctx, padX, barY, Math.max(4 * s, barW * frame.trackProgress), barH, 2 * s);
    ctx.fill();
  }

  // 5. Centered Enlarged Photo Card Pop-up (User Confirmed: 卡片居中放大停留，附拍攝時間與海拔)
  if (frame.activePhoto && frame.activePhoto.opacity > 0.01) {
    const { photo, opacity, scale, lift } = frame.activePhoto;

    // Gentle backdrop veil so the centered photo stands out cleanly while 3D map remains legible
    ctx.save();
    ctx.fillStyle = `rgba(8, 12, 16, ${(opacity * 0.44).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);

    ctx.globalAlpha = opacity;

    const maxCardW = width * 0.84;
    const maxImgH = height * 0.52;
    const framePad = 14 * s;
    const captionText = photo.caption.trim();
    const hasCaption = captionText.length > 0;
    const footerH = hasCaption ? 78 * s : 48 * s;

    const imgNaturalW = photo.imageEl?.naturalWidth || photo.width || 1200;
    const imgNaturalH = photo.imageEl?.naturalHeight || photo.height || 900;
    const aspect = imgNaturalW / Math.max(1, imgNaturalH);

    // Compute best-fit photo display box without clipping subject
    let imgW = maxCardW - framePad * 2;
    let imgH = imgW / aspect;
    if (imgH > maxImgH) {
      imgH = maxImgH;
      imgW = imgH * aspect;
    }

    const cardW = Math.max(width * 0.62, imgW + framePad * 2);
    const cardH = framePad + imgH + footerH;
    const cx = width / 2;
    const cy = height * 0.49 + lift * s;

    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    const cardX = -cardW / 2;
    const cardY = -cardH / 2;

    // Card surface & depth shadow
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 44 * s;
    ctx.shadowOffsetY = 18 * s;
    ctx.fillStyle = '#14191F';
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 20 * s);
    ctx.fill();
    ctx.restore();

    // Crisp outer hairline border
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = Math.max(1.2, 1.5 * s);
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 20 * s);
    ctx.stroke();

    // Clipped photo area
    const imgX = -imgW / 2;
    const imgY = cardY + framePad;
    const innerRadius = Math.max(6 * s, 20 * s - framePad);

    ctx.save();
    drawRoundedRect(ctx, imgX, imgY, imgW, imgH, innerRadius);
    ctx.clip();

    if (photo.imageEl && photo.imageEl.complete && photo.imageEl.naturalWidth > 0) {
      ctx.drawImage(photo.imageEl, imgX, imgY, imgW, imgH);
    } else {
      ctx.fillStyle = '#1E2730';
      ctx.fillRect(imgX, imgY, imgW, imgH);
      ctx.fillStyle = '#94A3B8';
      ctx.font = `600 ${Math.round(20 * s)}px ${sansFont}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('相片載入中…', 0, imgY + imgH / 2);
      ctx.textAlign = 'left';
    }
    ctx.restore();

    // Card Footer: Capture Time, Elevation & Optional Caption (omitted when blank)
    const { timeStr } = formatTimestamp(photo.displayTimeMs);
    const metaY = imgY + imgH + (hasCaption ? 26 * s : footerH / 2);
    const leftEdge = cardX + framePad + 6 * s;
    const rightEdge = cardX + cardW - framePad - 6 * s;

    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#F59E0B';
    ctx.font = `600 ${Math.round(21 * s)}px ${monoFont}`;
    const timeAndEle = `${timeStr}  ·  ${Math.round(photo.ele).toLocaleString()} m`;
    ctx.fillText(timeAndEle, leftEdge, metaY);

    // Small subtle hold progress bar on top right of footer
    const holdProg = Math.min(
      1,
      frame.activePhoto.localTimeSec / Math.max(0.1, frame.activePhoto.durationSec)
    );
    const progW = 54 * s;
    const progH = 4 * s;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    drawRoundedRect(ctx, rightEdge - progW, metaY - progH / 2, progW, progH, 2 * s);
    ctx.fill();
    ctx.fillStyle = '#F59E0B';
    drawRoundedRect(
      ctx,
      rightEdge - progW,
      metaY - progH / 2,
      Math.max(4 * s, progW * holdProg),
      progH,
      2 * s
    );
    ctx.fill();

    // Only render caption line when user explicitly provided a title
    if (hasCaption) {
      ctx.fillStyle = '#E6EDF3';
      ctx.font = `600 ${Math.round(20 * s)}px ${sansFont}`;
      ctx.fillText(captionText, leftEdge, metaY + 30 * s, cardW - framePad * 2 - 12 * s);
    }

    ctx.restore();
  }

  ctx.restore();
}
