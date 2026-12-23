import { ProjectState, MediaAsset, ASPECTS } from './types';
import { MediaElements, drawScene, ensureVideo, ensureAudio, syncVideos } from './engine';

export interface ExportResult {
  blob: Blob;
  ext: string;
  mime: string;
}

export function exportSize(aspect: keyof typeof ASPECTS, quality: '720p' | '1080p') {
  const a = ASPECTS[aspect];
  const target = quality === '1080p' ? 1920 : 1280;
  // fit longer side logic: use width for landscape, height for portrait
  let w: number, h: number;
  if (a.w >= a.h) {
    w = target;
    h = Math.round((target * a.h) / a.w);
  } else {
    h = target === 1920 ? 1920 : 1280;
    if (quality === '720p') h = 1280;
    w = Math.round((h * a.w) / a.h);
  }
  // even numbers for encoders
  w = Math.round(w / 2) * 2;
  h = Math.round(h / 2) * 2;
  return { w, h };
}

export function pickMime(): { mime: string; ext: string } {
  const candidates = [
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  for (const m of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) {
      return { mime: m, ext: m.includes('mp4') ? 'mp4' : 'webm' };
    }
  }
  return { mime: '', ext: 'webm' };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Renders the project in realtime onto an offscreen canvas, captures stream
 * + mixed audio (video audio + music) and records with MediaRecorder.
 */
export async function exportProject(
  project: ProjectState,
  assets: Map<string, MediaAsset>,
  el: MediaElements,
  duration: number,
  quality: '720p' | '1080p',
  onProgress: (p: number) => void,
  signal: { cancelled: boolean }
): Promise<ExportResult> {
  const { w, h } = exportSize(project.settings.aspect, quality);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const stream = canvas.captureStream(30);

  // ---- Audio graph ----
  let audioCtx: AudioContext | null = null;
  let dest: MediaStreamAudioDestinationNode | null = null;
  const gainNodes = new Map<string, GainNode>();
  const srcNodes = new Map<string, MediaElementAudioSourceNode>();
  try {
    audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    dest = audioCtx.createMediaStreamDestination();
    stream.addTrack(dest.stream.getAudioTracks()[0]);
  } catch {}

  const getGain = (key: string) => {
    if (!audioCtx || !dest) return null;
    let g = gainNodes.get(key);
    if (!g) {
      g = audioCtx.createGain();
      g.gain.value = 0;
      g.connect(dest);
      gainNodes.set(key, g);
    }
    return g;
  };
  const connectSource = (key: string, mediaEl: HTMLMediaElement) => {
    if (!audioCtx || !dest || srcNodes.has(key)) return;
    try {
      const src = audioCtx.createMediaElementSource(mediaEl);
      const g = getGain(key)!;
      src.connect(g);
      srcNodes.set(key, src);
    } catch {}
  };

  // Pre-connect all video/audio elements
  for (const clip of project.clips) {
    const a = assets.get(clip.assetId);
    if (a?.kind === 'video') connectSource('clip:' + clip.id, ensureVideo(el, a));
  }
  for (const m of project.music) {
    const a = assets.get(m.assetId);
    if (a) connectSource('music:' + m.id, ensureAudio(el, a));
  }
  if (audioCtx) await audioCtx.resume().catch(() => {});

  // Silence video elements' own output during export (they route through graph; set muted=false but gain 0 when inactive)
  // Note: createMediaElementSource reroutes element audio into graph; element volume still matters — we control via gain nodes.

  const { mime, ext } = pickMime();
  const rec = new MediaRecorder(stream, {
    ...(mime ? { mimeType: mime } : {}),
    videoBitsPerSecond: quality === '1080p' ? 10_000_000 : 6_000_000,
    audioBitsPerSecond: 192_000,
  });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise<void>((res) => { rec.onstop = () => res(); });

  // Seek everything to start
  const v1 = project.clips.filter((c) => c.track === 'V1');
  let acc = 0;
  const startOffsets = new Map<string, number>();
  for (const c of v1) { startOffsets.set(c.id, acc); acc += c.duration; }
  for (const c of project.clips) if (c.track === 'V2') startOffsets.set(c.id, c.start);

  for (const clip of project.clips) {
    const a = assets.get(clip.assetId);
    if (a?.kind === 'video') {
      const v = ensureVideo(el, a);
      v.muted = false;
      v.volume = 1;
      try { v.currentTime = clip.trimStart; } catch {}
    }
  }
  for (const m of project.music) {
    const a = assets.get(m.assetId);
    if (a) {
      const au = ensureAudio(el, a);
      au.volume = 1;
      try { au.currentTime = 0; } catch {}
    }
  }
  await sleep(350);

  const t0 = performance.now();
  rec.start(250);
  let lastT = -1;
  let raf = 0;

  await new Promise<void>((resolve, reject) => {
    const frame = () => {
      if (signal.cancelled) { resolve(); return; }
      const elapsed = (performance.now() - t0) / 1000;
      const t = Math.min(elapsed, duration);
      if (t > lastT) {
        lastT = t;
        drawScene(ctx, w, h, t, project.clips, project.texts, assets, el, project.settings, true);
        // audio gains
        if (audioCtx) {
          const now = audioCtx.currentTime;
          for (const clip of project.clips) {
            const g = gainNodes.get('clip:' + clip.id);
            if (!g) continue;
            const s = startOffsets.get(clip.id) ?? 0;
            const local = t - s;
            let vol = 0;
            if (local >= 0 && local < clip.duration && !clip.muted) {
              vol = clip.volume;
              if (clip.fadeIn > 0 && local < clip.fadeIn) vol *= local / clip.fadeIn;
              if (clip.fadeOut > 0 && local > clip.duration - clip.fadeOut) vol *= Math.max(0, (clip.duration - local) / clip.fadeOut);
            }
            g.gain.setTargetAtTime(vol, now, 0.03);
          }
          for (const m of project.music) {
            const g = gainNodes.get('music:' + m.id);
            if (!g) continue;
            const local = t - m.start;
            let vol = 0;
            if (local >= 0 && local < m.duration) {
              vol = m.volume;
              if (m.fadeIn > 0 && local < m.fadeIn) vol *= local / m.fadeIn;
              if (m.fadeOut > 0 && local > m.duration - m.fadeOut) vol *= Math.max(0, (m.duration - local) / m.fadeOut);
            }
            g.gain.setTargetAtTime(vol, now, 0.03);
          }
        }
        // drive media elements
        syncVideos(t, project.clips, assets, el, true, 1);
        // music elements
        for (const m of project.music) {
          const a = assets.get(m.assetId);
          if (!a) continue;
          const au = ensureAudio(el, a);
          const local = t - m.start;
          if (local >= 0 && local < m.duration) {
            const srcT = local % (au.duration || local + 1 || 1);
            if (Math.abs(au.currentTime - srcT) > 0.4) { try { au.currentTime = srcT; } catch {} }
            if (au.paused) au.play().catch(() => {});
          } else if (!au.paused) au.pause();
        }
        onProgress(Math.min(1, t / Math.max(0.1, duration)));
      }
      if (elapsed >= duration) { resolve(); return; }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  });

  cancelAnimationFrame(raf);
  // pause all media
  el.videos.forEach((v) => { if (!v.paused) v.pause(); v.muted = true; });
  el.audios.forEach((a) => { if (!a.paused) a.pause(); });
  if (rec.state !== 'inactive') rec.stop();
  await stopped;
  try { await audioCtx?.close(); } catch {}

  const type = mime || 'video/webm';
  const blob = new Blob(chunks, { type });
  return { blob, ext, mime: type };
}
