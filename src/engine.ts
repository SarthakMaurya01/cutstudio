import { Clip, TextOverlay, MediaAsset, ProjectSettings, FILTERS, clipStart } from './types';

export interface MediaElements {
  videos: Map<string, HTMLVideoElement>;
  images: Map<string, HTMLImageElement>;
  audios: Map<string, HTMLAudioElement>;
}

export function createElements(): MediaElements {
  return { videos: new Map(), images: new Map(), audios: new Map() };
}

export function ensureVideo(el: MediaElements, asset: MediaAsset): HTMLVideoElement {
  let v = el.videos.get(asset.id);
  if (!v) {
    v = document.createElement('video');
    v.src = asset.url;
    v.crossOrigin = 'anonymous';
    v.playsInline = true;
    v.muted = true;
    v.preload = 'auto';
    el.videos.set(asset.id, v);
  }
  return v;
}

export function ensureImage(el: MediaElements, asset: MediaAsset): HTMLImageElement {
  let img = el.images.get(asset.id);
  if (!img) {
    img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = asset.url;
    el.images.set(asset.id, img);
  }
  return img;
}

export function ensureAudio(el: MediaElements, asset: MediaAsset): HTMLAudioElement {
  let a = el.audios.get(asset.id);
  if (!a) {
    a = document.createElement('audio');
    a.src = asset.url;
    a.preload = 'auto';
    el.audios.set(asset.id, a);
  }
  return a;
}

function filterCss(id: string): string {
  return FILTERS.find((f) => f.id === id)?.css || 'none';
}

function drawMedia(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  W: number,
  H: number,
  clip: Clip,
  alpha: number
) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.filter = filterCss(clip.filter);
  const baseScale = Math.max(W / srcW, H / srcH) * clip.scale;
  const dw = srcW * baseScale;
  const dh = srcH * baseScale;
  ctx.translate(W / 2 + clip.x * W, H / 2 + clip.y * H);
  ctx.rotate((clip.rotation * Math.PI) / 180);
  if (clip.flipH) ctx.scale(-1, 1);
  ctx.drawImage(source, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) { lines.push(''); continue; }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = line + ' ' + words[i];
      if (ctx.measureText(test).width > maxWidth && line.length > 0) {
        lines.push(line);
        line = words[i];
      } else line = test;
    }
    lines.push(line);
  }
  return lines;
}

function drawText(ctx: CanvasRenderingContext2D, t: TextOverlay, local: number, W: number, H: number) {
  let alpha = t.opacity;
  let scaleAnim = 1;
  let dx = 0;
  if (t.anim === 'fade') {
    alpha *= Math.min(1, local / 0.35);
  } else if (t.anim === 'pop') {
    const p = Math.min(1, local / 0.3);
    scaleAnim = 0.6 + 0.4 * p;
    alpha *= p;
  } else if (t.anim === 'slide') {
    const p = Math.min(1, local / 0.4);
    dx = (1 - p) * -W * 0.08;
    alpha *= p;
  }
  // fade out near end
  const remain = t.duration - local;
  if (remain < 0.3) alpha *= Math.max(0, remain / 0.3);

  const fontPx = Math.max(10, t.fontSize * W * scaleAnim);
  const weight = t.bold ? '800' : '400';
  const style = t.italic ? 'italic ' : '';
  ctx.save();
  ctx.font = `${style}${weight} ${fontPx}px ${t.fontFamily}`;
  ctx.textAlign = t.align;
  ctx.textBaseline = 'middle';
  const cx = t.x * W + dx;
  const cy = t.y * H;
  ctx.translate(cx, cy);
  ctx.rotate((t.rotation * Math.PI) / 180);
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

  const maxW = W * 0.86;
  const lines = wrapText(ctx, t.text || 'Text', maxW);
  const lineH = fontPx * 1.25;
  const blockH = lines.length * lineH;
  const padX = fontPx * 0.45;
  const padY = fontPx * 0.28;

  if (t.bgEnabled) {
    let blockW = 0;
    for (const l of lines) blockW = Math.max(blockW, ctx.measureText(l).width);
    ctx.fillStyle = t.bgColor;
    const rx = t.align === 'center' ? -blockW / 2 : t.align === 'left' ? 0 : -blockW;
    const r = fontPx * 0.22;
    const bx = rx - padX, by = -blockH / 2 - padY, bw = blockW + padX * 2, bh = blockH + padY * 2;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, r);
    ctx.fill();
  }

  ctx.fillStyle = t.color;
  // soft shadow for readability when no bg
  if (!t.bgEnabled) {
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = fontPx * 0.12;
    ctx.shadowOffsetY = fontPx * 0.04;
  }
  lines.forEach((line, i) => {
    const ly = -blockH / 2 + lineH * (i + 0.5);
    const lx = t.align === 'center' ? 0 : t.align === 'left' ? 0 : 0;
    ctx.fillText(line, lx, ly);
  });
  ctx.restore();
}

/**
 * Draws the full scene at timeline time `t` onto ctx sized W×H.
 * Returns the active clips for audio syncing.
 */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  t: number,
  clips: Clip[],
  texts: TextOverlay[],
  assets: Map<string, MediaAsset>,
  el: MediaElements,
  settings: ProjectSettings,
  forExport: boolean
): { activeV1?: Clip; activeV2?: Clip } {
  ctx.save();
  ctx.fillStyle = settings.bgColor;
  ctx.fillRect(0, 0, W, H);

  const v1 = clips.filter((c) => c.track === 'V1');
  const v2 = clips.filter((c) => c.track === 'V2').sort((a, b) => a.start - b.start);

  let activeV1: Clip | undefined;
  let activeV2: Clip | undefined;

  const drawClip = (clip: Clip, local: number) => {
    const asset = assets.get(clip.assetId);
    if (!asset) return;
    let alpha = clip.opacity;
    if (clip.fadeIn > 0 && local < clip.fadeIn) alpha *= local / clip.fadeIn;
    if (clip.fadeOut > 0 && local > clip.duration - clip.fadeOut) {
      alpha *= Math.max(0, (clip.duration - local) / clip.fadeOut);
    }
    alpha = Math.max(0, Math.min(1, alpha));
    if (asset.kind === 'video') {
      const v = ensureVideo(el, asset);
      if (v.readyState >= 2 && v.videoWidth > 0) {
        drawMedia(ctx, v, v.videoWidth, v.videoHeight, W, H, clip, alpha);
      }
    } else if (asset.kind === 'image') {
      const img = ensureImage(el, asset);
      if (img.complete && img.naturalWidth > 0) {
        drawMedia(ctx, img, img.naturalWidth, img.naturalHeight, W, H, clip, alpha);
      }
    }
  };

  // V1 base
  let acc = 0;
  for (const c of v1) {
    const s = acc;
    acc += c.duration;
    if (t >= s && t < s + c.duration) {
      activeV1 = c;
      drawClip(c, t - s);
      break;
    }
  }
  // V2 overlays
  for (const c of v2) {
    if (t >= c.start && t < c.start + c.duration) {
      activeV2 = c;
      drawClip(c, t - c.start);
    }
  }
  // Texts on top
  for (const tx of texts) {
    if (t >= tx.start && t < tx.start + tx.duration) {
      drawText(ctx, tx, t - tx.start, W, H);
    }
  }
  ctx.restore();
  return { activeV1, activeV2 };
}

/** Sync hidden video elements to timeline time. Call on seek/pause frames too. */
export function syncVideos(
  t: number,
  clips: Clip[],
  assets: Map<string, MediaAsset>,
  el: MediaElements,
  playing: boolean,
  rate: number
) {
  const v1 = clips.filter((c) => c.track === 'V1');
  let acc = 0;
  const activeIds = new Set<string>();
  const applyTo = (clip: Clip, local: number) => {
    const asset = assets.get(clip.assetId);
    if (!asset || asset.kind !== 'video') return;
    const v = ensureVideo(el, asset);
    activeIds.add(clip.id);
    const srcTime = clip.trimStart + local * clip.speed;
    const drift = Math.abs(v.currentTime - srcTime);
    if (drift > 0.25 || (!playing && drift > 0.02)) {
      try { v.currentTime = Math.min(srcTime, Math.max(0, (v.duration || srcTime) - 0.05)); } catch {}
    }
    v.playbackRate = clip.speed * rate;
    if (playing) {
      if (v.paused) v.play().catch(() => {});
    } else {
      if (!v.paused) v.pause();
    }
  };
  for (const c of v1) {
    const s = acc;
    acc += c.duration;
    if (t >= s && t < s + c.duration) applyTo(c, t - s);
  }
  for (const c of clips.filter((x) => x.track === 'V2')) {
    if (t >= c.start && t < c.start + c.duration) applyTo(c, t - c.start);
  }
  // pause non-active videos that are playing
  el.videos.forEach((v) => {
    // if not referenced by an active clip, pause
    let referenced = false;
    clips.forEach((c) => {
      const a = assets.get(c.assetId);
      if (a && el.videos.get(a.id) === v) {
        const s = c.track === 'V2' ? c.start : 0;
        if (c.track === 'V1') {
          let a2 = 0;
          for (const cc of v1) { if (cc.id === c.id) { if (t >= a2 && t < a2 + cc.duration) referenced = true; } a2 += cc.duration; }
        } else if (t >= s && t < s + c.duration) referenced = true;
      }
    });
    if (!referenced && !v.paused) v.pause();
  });
}

export function loadAssetMetadata(asset: MediaAsset, onDone: (a: MediaAsset) => void) {
  if (asset.kind === 'video') {
    const v = document.createElement('video');
    v.src = asset.url;
    v.muted = true;
    v.onloadedmetadata = () => {
      asset.duration = v.duration || 0;
      asset.width = v.videoWidth;
      asset.height = v.videoHeight;
      // grab thumbnail at 10% or 0.5s
      try {
        v.currentTime = Math.min(1, (v.duration || 1) * 0.15);
      } catch {}
      v.onseeked = () => {
        try {
          const c = document.createElement('canvas');
          c.width = 320; c.height = Math.max(2, Math.round(320 * (v.videoHeight / Math.max(1, v.videoWidth))));
          const x = c.getContext('2d');
          if (x) { x.drawImage(v, 0, 0, c.width, c.height); asset.thumb = c.toDataURL('image/jpeg', 0.7); }
        } catch {}
        onDone(asset);
      };
      setTimeout(() => onDone(asset), 2500);
    };
    v.onerror = () => onDone(asset);
  } else if (asset.kind === 'image') {
    const img = new Image();
    img.src = asset.url;
    img.onload = () => { asset.width = img.naturalWidth; asset.height = img.naturalHeight; asset.thumb = asset.url; asset.duration = 5; onDone(asset); };
    img.onerror = () => onDone(asset);
  } else if (asset.kind === 'audio') {
    const a = document.createElement('audio');
    a.src = asset.url;
    a.onloadedmetadata = () => { asset.duration = a.duration || 0; onDone(asset); };
    a.onerror = () => onDone(asset);
  }
}
