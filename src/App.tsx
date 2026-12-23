import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play, Pause, SkipBack, SkipForward, Scissors, Trash2, Copy, Undo2, Redo2, Download, X,
  Upload, Film, Music, Type, Image as ImageIcon, Sparkles, Volume2, VolumeX, Maximize,
  ChevronLeft, ChevronRight, Plus, Layers, Wand2, Save, FolderOpen, RotateCcw, FlipHorizontal2,
  MousePointer2, Clock, Gauge, SlidersHorizontal, Check, Magnet, ZoomIn, ZoomOut,
} from 'lucide-react';
import {
  MediaAsset, Clip, TextOverlay, MusicClip, ProjectState, AspectKey,
  ASPECTS, FILTERS, TEXT_PRESETS, EMOJIS, FONT_OPTIONS, DEMO_VIDEOS,
  uid, fmtTime, fmtTimeMs, clipStart, totalDuration, emptyProject, findFreeLane,
} from './types';
import { MediaElements, createElements, drawScene, syncVideos, loadAssetMetadata, ensureVideo, ensureAudio } from './engine';
import { exportProject, exportSize } from './exporter';

type PanelTab = 'media' | 'text' | 'audio' | 'filters' | 'canvas';
declare global { interface Window { CutStudioDesktop?: { platform: string; saveVideo: (n: string, b: string) => Promise<any>; saveFileDialog: (n: string, b: string) => Promise<any> } } }
type Selection =
  | { kind: 'clip'; id: string }
  | { kind: 'text'; id: string }
  | { kind: 'music'; id: string }
  | null;

interface Snapshot { clips: Clip[]; texts: TextOverlay[]; music: MusicClip[]; settings: ProjectState['settings']; title: string; }

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

function waveBars(seedStr: string, width: number) {
  const bars = Math.max(8, Math.min(110, Math.floor(width / 6)));
  let seed = 7;
  for (const ch of seedStr) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const out = [];
  for (let i = 0; i < bars; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const h = 18 + ((seed >> 8) % 72);
    out.push(<span key={i} style={{ height: h + '%' }} />);
  }
  return out;
}

function snapshotOf(p: ProjectState): Snapshot {
  return { clips: clone(p.clips), texts: clone(p.texts), music: clone(p.music), settings: clone(p.settings), title: p.title };
}

export default function App() {
  const [project, setProject] = useState<ProjectState>(emptyProject);
  const [assets, setAssets] = useState<Map<string, MediaAsset>>(new Map());
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [tab, setTab] = useState<PanelTab>('media');
  const [selection, setSelection] = useState<Selection>(null);
  const [history, setHistory] = useState<Snapshot[]>([]);
  const [future, setFuture] = useState<Snapshot[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [zoom, setZoom] = useState(28); // px per second
  const [snapTime, setSnapTime] = useState<number | null>(null);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [dropPreview, setDropPreview] = useState<{ time: number; type: string | null; lane: number | null } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState<{ pct: number; done?: string } | null>(null);
  const [mobileView, setMobileView] = useState<'edit' | 'preview'>('edit');

  const elementsRef = useRef<MediaElements>(createElements());
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const rafRef = useRef<number>(0);
  const lastTsRef = useRef<number>(0);
  const timeRef = useRef(0);
  const playingRef = useRef(false);
  const exportCancelRef = useRef({ cancelled: false });
  const dragRef = useRef<any>(null);
  const tlScrollRef = useRef<HTMLDivElement>(null);
  const tlInnerRef = useRef<HTMLDivElement>(null);
  const dragAssetRef = useRef<string | null>(null);
  const toastTimer = useRef<any>(null);

  const duration = useMemo(() => totalDuration(project.clips, project.texts, project.music), [project]);
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const projectRef = useRef(project);
  projectRef.current = project;
  const assetsRef = useRef(assets);
  assetsRef.current = assets;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2800);
  }, []);

  // ---------- history ----------
  const commit = useCallback((next: ProjectState, recordHistory = true) => {
    setProject((prev) => {
      if (recordHistory) {
        setHistory((h) => [...h.slice(-59), snapshotOf(prev)]);
        setFuture([]);
      }
      return next;
    });
  }, []);

  const updateProject = useCallback((fn: (p: ProjectState) => ProjectState, recordHistory = true) => {
    setProject((prev) => {
      const next = fn(clone(prev));
      if (recordHistory) {
        setHistory((h) => [...h.slice(-59), snapshotOf(prev)]);
        setFuture([]);
      }
      return next;
    });
  }, []);

  const undo = useCallback(() => {
    setHistory((h) => {
      if (!h.length) return h;
      const prevSnap = h[h.length - 1];
      setFuture((f) => [...f, snapshotOf(projectRef.current)]);
      setProject({ ...projectRef.current, ...clone(prevSnap) });
      setSelection(null);
      return h.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setFuture((f) => {
      if (!f.length) return f;
      const nextSnap = f[f.length - 1];
      setHistory((h) => [...h, snapshotOf(projectRef.current)]);
      setProject({ ...projectRef.current, ...clone(nextSnap) });
      setSelection(null);
      return f.slice(0, -1);
    });
  }, []);

  // ---------- playback ----------
  const setTimeBoth = useCallback((t: number) => {
    const clamped = Math.max(0, Math.min(t, durationRef.current));
    timeRef.current = clamped;
    setTime(clamped);
  }, []);

  const togglePlay = useCallback(() => {
    setPlaying((p) => {
      const next = !p;
      playingRef.current = next;
      if (next && timeRef.current >= durationRef.current - 0.05) {
        timeRef.current = 0; setTime(0);
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const loopFn = (ts: number) => {
      const dt = lastTsRef.current ? (ts - lastTsRef.current) / 1000 : 0;
      lastTsRef.current = ts;
      if (playingRef.current) {
        let t = timeRef.current + dt;
        if (t >= durationRef.current) {
          if (loop) t = 0;
          else { t = durationRef.current; playingRef.current = false; setPlaying(false); }
        }
        timeRef.current = t;
        setTime(t);
      }
      rafRef.current = requestAnimationFrame(loopFn);
    };
    rafRef.current = requestAnimationFrame(loopFn);
    return () => cancelAnimationFrame(rafRef.current);
  }, [loop]);

  // ---------- canvas render ----------
  const aspect = ASPECTS[project.settings.aspect];
  const canvasW = 960;
  const canvasH = Math.round(960 * aspect.h / aspect.w);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawScene(ctx, canvas.width, canvas.height, timeRef.current, projectRef.current.clips, projectRef.current.texts, assetsRef.current, elementsRef.current, projectRef.current.settings, false);
  });

  useEffect(() => {
    syncVideos(timeRef.current, projectRef.current.clips, assetsRef.current, elementsRef.current, playing, 1);
    // music playback sync (preview)
    const t = timeRef.current;
    projectRef.current.music.forEach((m) => {
      const a = assetsRef.current.get(m.assetId);
      if (!a) return;
      const au = ensureAudio(elementsRef.current, a);
      const local = t - m.start;
      if (playing && local >= 0 && local < m.duration) {
        const srcT = local % (au.duration || (local + 1) || 1);
        if (Math.abs(au.currentTime - srcT) > 0.5) { try { au.currentTime = srcT; } catch {} }
        au.volume = m.volume * (m.fadeIn > 0 && local < m.fadeIn ? local / m.fadeIn : 1) * (m.fadeOut > 0 && local > m.duration - m.fadeOut ? Math.max(0, (m.duration - local) / m.fadeOut) : 1);
        if (au.paused) au.play().catch(() => {});
      } else if (!au.paused) au.pause();
    });
    // clip volumes (preview, best-effort)
    projectRef.current.clips.forEach((c) => {
      const a = assetsRef.current.get(c.assetId);
      if (!a || a.kind !== 'video') return;
      const v = ensureVideo(elementsRef.current, a);
      v.muted = c.muted || c.volume === 0;
      v.volume = Math.max(0, Math.min(1, c.volume));
    });
  }, [time, playing, project]);

  // clamp time when duration shrinks
  useEffect(() => {
    if (timeRef.current > duration) setTimeBoth(duration);
  }, [duration, setTimeBoth]);

  // CapCut-style: timeline follows the playhead while playing
  useEffect(() => {
    if (!playing) return;
    const sc = tlScrollRef.current;
    if (!sc) return;
    const x = 86 + timeRef.current * zoom;
    if (x < sc.scrollLeft + 90 || x > sc.scrollLeft + sc.clientWidth - 40) {
      sc.scrollLeft = Math.max(0, x - 140);
    }
  }, [time, playing, zoom]);

  // ---------- media import ----------
  const addAssets = useCallback(async (files: FileList | File[] | MediaAsset[], opts?: { silent?: boolean }) => {
    const list = Array.from(files as any) as any[];
    const newAssets: MediaAsset[] = [];
    for (const item of list) {
      if (item instanceof File) {
        const url = URL.createObjectURL(item);
        const kind: MediaAsset['kind'] = item.type.startsWith('video') ? 'video' : item.type.startsWith('image') ? 'image' : item.type.startsWith('audio') ? 'audio' : 'video';
        const asset: MediaAsset = { id: uid(), kind, name: item.name.replace(/\.[^.]+$/, ''), url, duration: kind === 'image' ? 5 : 0 };
        newAssets.push(asset);
      } else if (item && typeof item === 'object' && 'url' in item) {
        newAssets.push({ ...(item as MediaAsset), id: uid() });
      }
    }
    if (!newAssets.length) return;
    setAssets((prev) => {
      const next = new Map(prev);
      newAssets.forEach((a) => next.set(a.id, a));
      return next;
    });
    // load metadata async then patch durations
    newAssets.forEach((a) => {
      loadAssetMetadata({ ...a }, (done) => {
        setAssets((prev) => {
          const next = new Map(prev);
          const cur = next.get(a.id);
          if (cur) next.set(a.id, { ...cur, duration: done.duration || cur.duration, thumb: done.thumb || cur.thumb, width: done.width, height: done.height });
          return next;
        });
      });
    });
    if (!opts?.silent) showToast(`Imported ${newAssets.length} file${newAssets.length > 1 ? 's' : ''} — click + to add to timeline`);
    return newAssets;
  }, [showToast]);

  const addDemo = useCallback(async (index = 0) => {
    const d = DEMO_VIDEOS[index % DEMO_VIDEOS.length];
    const asset: MediaAsset = { id: uid(), kind: 'video', name: d.name, url: d.url, duration: 0 };
    setAssets((prev) => new Map(prev).set(asset.id, asset));
    showToast('Loading demo video…');
    loadAssetMetadata({ ...asset }, (done) => {
      setAssets((prev) => {
        const next = new Map(prev);
        const cur = next.get(asset.id);
        if (cur) next.set(asset.id, { ...cur, duration: done.duration || 15, thumb: done.thumb });
        return next;
      });
      // auto-add to timeline
      setTimeout(() => {
        addClipToTimeline(asset.id, done.duration || 15);
      }, 50);
    });
  }, [showToast]);

  const addClipToTimeline = useCallback((assetId: string, knownDuration?: number, track: 'V1' | 'V2' = 'V1') => {
    const asset = assetsRef.current.get(assetId);
    if (!asset) return;
    const dur = knownDuration || asset.duration || (asset.kind === 'image' ? 5 : 10);
    const clipDur = asset.kind === 'image' ? 5 : dur;
    const start = track === 'V2' ? timeRef.current : 0;
    const lane = track === 'V2'
      ? findFreeLane(projectRef.current.clips.filter((c) => c.track === 'V2'), start, clipDur)
      : 0;
    const clip: Clip = {
      id: uid(), assetId, track, lane, start,
      trimStart: 0, duration: clipDur,
      speed: 1, volume: 0.9, muted: false, filter: 'none', opacity: 1,
      scale: 1, x: 0, y: 0, rotation: 0, flipH: false, fadeIn: 0, fadeOut: 0.4,
      label: asset.name,
    };
    updateProject((p) => { p.clips.push(clip); return p; });
    setSelection({ kind: 'clip', id: clip.id });
    setTab('media');
    showToast(track === 'V2' ? `Overlay added at playhead${lane > 0 ? ` on track V${lane + 2}` : ''}` : 'Clip added to timeline');
  }, [updateProject, showToast]);


  const addMusicToTimeline = useCallback((assetId: string, atTime?: number, laneHint?: number | null) => {
    const asset = assetsRef.current.get(assetId);
    if (!asset) return;
    const start = atTime ?? timeRef.current;
    const dur = asset.duration || 30;
    const free = findFreeLane(projectRef.current.music, start, dur);
    const lane = (laneHint != null && laneHint === free) ? laneHint : free;
    const m: MusicClip = { id: uid(), assetId, lane, start, duration: dur, volume: 0.35, fadeIn: 1, fadeOut: 2 };
    updateProject((p) => { p.music.push(m); return p; });
    setSelection({ kind: 'music', id: m.id });
    showToast(lane > 0 ? `Music added on its own track A${lane + 1}` : 'Music added — edges drag karke trim karo, S se split karo');
  }, [updateProject, showToast]);


  const addText = useCallback((patch?: Partial<TextOverlay>, text?: string) => {
    const start = timeRef.current;
    const t: TextOverlay = {
      id: uid(), lane: 0, text: text ?? 'Your text here', start, duration: 4,
      x: 0.5, y: 0.5, fontSize: 0.06, color: '#ffffff', bgEnabled: false, bgColor: '#000000',
      bold: true, italic: false, align: 'center', fontFamily: FONT_OPTIONS[0], anim: 'fade', opacity: 1, rotation: 0,
      ...patch,
    };
    if (patch?.lane == null) t.lane = findFreeLane(projectRef.current.texts, start, t.duration);
    updateProject((p) => { p.texts.push(t); return p; });
    setSelection({ kind: 'text', id: t.id });
    if (t.lane > 0) showToast(`Text added on track T${t.lane + 1}`);
  }, [updateProject, showToast]);


  // ---------- clip ops ----------
  const splitItemAt = useCallback((kind: 'clip' | 'text' | 'music', id: string, t: number): boolean => {
    const p = clone(projectRef.current);
    let newId = '';
    if (kind === 'clip') {
      const c = p.clips.find((x) => x.id === id);
      if (!c) return false;
      let s = c.start;
      if (c.track === 'V1') { let acc = 0; for (const cc of p.clips.filter((x) => x.track === 'V1')) { if (cc.id === id) { s = acc; break; } acc += cc.duration; } }
      const local = t - s;
      if (local <= 0.05 || local >= c.duration - 0.05) return false;
      const idx = p.clips.findIndex((x) => x.id === id);
      const right: Clip = { ...clone(c), id: uid(), trimStart: c.trimStart + local * c.speed, duration: c.duration - local, fadeIn: 0 };
      if (c.track === 'V2') right.start = t;
      c.duration = local; c.fadeOut = 0;
      newId = right.id;
      p.clips.splice(idx + 1, 0, right);
    } else if (kind === 'text') {
      const tx = p.texts.find((x) => x.id === id);
      if (!tx) return false;
      const local = t - tx.start;
      if (local <= 0.05 || local >= tx.duration - 0.05) return false;
      const right: TextOverlay = { ...clone(tx), id: uid(), start: t, duration: tx.duration - local };
      tx.duration = local; newId = right.id; p.texts.push(right);
    } else {
      const m = p.music.find((x) => x.id === id);
      if (!m) return false;
      const local = t - m.start;
      if (local <= 0.05 || local >= m.duration - 0.05) return false;
      const right: MusicClip = { ...clone(m), id: uid(), start: t, duration: m.duration - local, fadeIn: 0 };
      m.duration = local; m.fadeOut = 0; newId = right.id; p.music.push(right);
    }
    setHistory((h) => [...h.slice(-59), snapshotOf(projectRef.current)]);
    setFuture([]);
    setProject(p);
    setSelection({ kind, id: newId });
    showToast('Split ho gaya — dono pieces alag hain');
    return true;
  }, [showToast]);

  const splitAtPlayhead = useCallback(() => {
    const t = timeRef.current;
    if (selection && splitItemAt(selection.kind, selection.id, t)) return;
    const p = projectRef.current;
    let acc = 0;
    for (const c of p.clips.filter((x) => x.track === 'V1')) {
      if (t > acc + 0.05 && t < acc + c.duration - 0.05) { splitItemAt('clip', c.id, t); return; }
      acc += c.duration;
    }
    for (const c of p.clips.filter((x) => x.track === 'V2')) if (t > c.start + 0.05 && t < c.start + c.duration - 0.05) { splitItemAt('clip', c.id, t); return; }
    for (const tx of p.texts) if (t > tx.start + 0.05 && t < tx.start + tx.duration - 0.05) { splitItemAt('text', tx.id, t); return; }
    for (const m of p.music) if (t > m.start + 0.05 && t < m.start + m.duration - 0.05) { splitItemAt('music', m.id, t); return; }
    showToast('Playhead ko kisi clip / music / text ke upar rakho, phir Split (S) dabao');
  }, [selection, splitItemAt, showToast]);

  const deleteById = useCallback((kind: 'clip' | 'text' | 'music', id: string) => {
    updateProject((p) => {
      if (kind === 'clip') p.clips = p.clips.filter((c) => c.id !== id);
      else if (kind === 'text') p.texts = p.texts.filter((x) => x.id !== id);
      else p.music = p.music.filter((x) => x.id !== id);
      return p;
    });
    setSelection((s) => (s && s.kind === kind && s.id === id ? null : s));
  }, [updateProject]);


  const deleteSelection = useCallback(() => {
    if (!selection) return;
    updateProject((p) => {
      if (selection.kind === 'clip') p.clips = p.clips.filter((c) => c.id !== selection.id);
      else if (selection.kind === 'text') p.texts = p.texts.filter((x) => x.id !== selection.id);
      else p.music = p.music.filter((x) => x.id !== selection.id);
      return p;
    });
    setSelection(null);
    showToast('Deleted');
  }, [selection, updateProject, showToast]);

  const duplicateSelection = useCallback(() => {
    if (!selection) return;
    updateProject((p) => {
      if (selection.kind === 'clip') {
        const c = p.clips.find((x) => x.id === selection.id);
        if (c) {
          const copy = { ...clone(c), id: uid() };
          if (copy.track === 'V2') copy.start = c.start + c.duration;
          const idx = p.clips.findIndex((x) => x.id === c.id);
          p.clips.splice(idx + 1, 0, copy);
          setSelection({ kind: 'clip', id: copy.id });
        }
      } else if (selection.kind === 'text') {
        const tx = p.texts.find((x) => x.id === selection.id);
        if (tx) {
          const copy = { ...clone(tx), id: uid(), start: tx.start + tx.duration };
          p.texts.push(copy);
          setSelection({ kind: 'text', id: copy.id });
        }
      } else {
        const m = p.music.find((x) => x.id === selection.id);
        if (m) {
          const copy = { ...clone(m), id: uid(), start: m.start + m.duration };
          p.music.push(copy);
          setSelection({ kind: 'music', id: copy.id });
        }
      }
      return p;
    });
  }, [selection, updateProject]);

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); setTimeBoth(timeRef.current + (e.shiftKey ? 1 : 0.1)); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); setTimeBoth(timeRef.current - (e.shiftKey ? 1 : 0.1)); }
      else if (e.key === 'Delete' || e.key === 'Backspace') deleteSelection();
      else if (e.key.toLowerCase() === 's') splitAtPlayhead();
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelection(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, setTimeBoth, deleteSelection, splitAtPlayhead, undo, redo, duplicateSelection]);

  // ---------- drag & drop files ----------
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => { e.preventDefault(); setDraggingFiles(true); };
    const onDragLeave = (e: DragEvent) => { if (e.relatedTarget === null) setDraggingFiles(false); };
    const onDragOver = (e: DragEvent) => e.preventDefault();
    const onDrop = async (e: DragEvent) => {
      e.preventDefault(); setDraggingFiles(false);
      const files = e.dataTransfer?.files;
      if (files && files.length) await addAssets(files);
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [addAssets]);

  // ---------- save / load project ----------
  const saveProject = () => {
    const data = { ...projectRef.current, assets: Array.from(assetsRef.current.values()).map((a) => ({ ...a, url: a.url.startsWith('blob:') ? '' : a.url })) };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${projectRef.current.title.replace(/\s+/g, '-').toLowerCase() || 'cutstudio'}.cutstudio.json`;
    a.click(); URL.revokeObjectURL(url);
    showToast('Project saved (note: local files need re-importing on another PC)');
  };

  const loadProjectFile = async (file: File) => {
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const loadedAssets = new Map<string, MediaAsset>();
      (data.assets || []).forEach((a: MediaAsset) => loadedAssets.set(a.id, a));
      setAssets(loadedAssets);
      setProject({ clips: (data.clips || []).map((c: any) => ({ lane: 0, ...c })), texts: (data.texts || []).map((t: any) => ({ lane: 0, ...t })), music: (data.music || []).map((m: any) => ({ lane: 0, ...m })), settings: data.settings || { aspect: '16:9', bgColor: '#000' }, title: data.title || 'My YouTube Video' });
      setHistory([]); setFuture([]); setSelection(null); setTimeBoth(0);
      showToast('Project loaded — re-import any local media files that are missing');
    } catch { showToast('Could not read that project file'); }
  };

  // ---------- export ----------
  const runExport = async (quality: '720p' | '1080p') => {
    if (!projectRef.current.clips.length) { showToast('Add a video clip first'); return; }
    setExportOpen(false);
    setExporting({ pct: 0 });
    exportCancelRef.current = { cancelled: false };
    setPlaying(false); playingRef.current = false;
    // pause preview media
    elementsRef.current.videos.forEach((v) => v.pause());
    elementsRef.current.audios.forEach((a) => a.pause());
    try {
      const result = await exportProject(projectRef.current, assetsRef.current, elementsRef.current, durationRef.current, quality, (p) => setExporting({ pct: Math.round(p * 100) }), exportCancelRef.current);
      const fileName = `${projectRef.current.title.replace(/\s+/g, '-').toLowerCase() || 'video'}-${quality}.${result.ext}`;
      const desktop = (window as any).CutStudioDesktop;
      if (desktop?.saveVideo) {
        const base64: string = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
          reader.readAsDataURL(result.blob);
        });
        const saved = await desktop.saveVideo(fileName, base64);
        if (!saved?.ok) throw new Error('Desktop save failed');
      } else {
        const url = URL.createObjectURL(result.blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      }
      setExporting({ pct: 100, done: `Saved .${result.ext} — ready for YouTube!` });
      showToast('Export complete — check your downloads');
    } catch (err) {
      console.error(err);
      setExporting(null);
      showToast('Export failed — try 720p or a shorter clip');
    }
  };

  // ---------- selection helpers ----------
  const selClip = selection?.kind === 'clip' ? project.clips.find((c) => c.id === selection.id) : undefined;
  const selText = selection?.kind === 'text' ? project.texts.find((t) => t.id === selection.id) : undefined;
  const selMusic = selection?.kind === 'music' ? project.music.find((m) => m.id === selection.id) : undefined;

  const patchClip = (id: string, patch: Partial<Clip>, record = false) => {
    updateProject((p) => {
      const c = p.clips.find((x) => x.id === id);
      if (c) Object.assign(c, patch);
      return p;
    }, record);
  };
  const patchText = (id: string, patch: Partial<TextOverlay>, record = false) => {
    updateProject((p) => {
      const t = p.texts.find((x) => x.id === id);
      if (t) Object.assign(t, patch);
      return p;
    }, record);
  };
  const patchMusic = (id: string, patch: Partial<MusicClip>, record = false) => {
    updateProject((p) => {
      const m = p.music.find((x) => x.id === id);
      if (m) Object.assign(m, patch);
      return p;
    }, record);
  };

  const assetList = Array.from(assets.values());
  const hasClips = project.clips.length > 0;

  // ---------- timeline geometry ----------
  const tlWidth = Math.max(900, duration * zoom + 200);
  const timeToX = (t: number) => t * zoom;

  const onRulerScrub = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const xToTime = (clientX: number) => Math.max(0, (clientX - rect.left) / zoom);
    setTimeBoth(xToTime(e.clientX));
    const move = (ev: MouseEvent) => setTimeBoth(xToTime(ev.clientX));
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };


  const startClipDrag = (e: React.MouseEvent, kind: 'clip' | 'text' | 'music', id: string, mode: 'move' | 'trimL' | 'trimR') => {
    e.stopPropagation();
    setSelection({ kind, id } as Selection);
    const startX = e.clientX;
    const startY = e.clientY;
    const orig: any = (() => {
      const p = projectRef.current;
      if (kind === 'clip') return clone(p.clips.find((c) => c.id === id)!);
      if (kind === 'text') return clone(p.texts.find((t) => t.id === id)!);
      return clone(p.music.find((m) => m.id === id)!);
    })();
    const isV1 = kind === 'clip' && orig.track === 'V1';
    const laneH = isV1 ? 54 : 46;
    const v1Before = (() => {
      if (!isV1) return 0;
      let acc = 0;
      for (const c of projectRef.current.clips.filter((x) => x.track === 'V1')) {
        if (c.id === id) return acc;
        acc += c.duration;
      }
      return 0;
    })();
    const origStart: number = isV1 ? v1Before : orig.start;
    const snapPoints = (): number[] => {
      const pts: number[] = [timeRef.current];
      const p = projectRef.current;
      let acc = 0;
      for (const c of p.clips.filter((x) => x.track === 'V1')) { pts.push(acc, acc + c.duration); acc += c.duration; }
      p.clips.filter((x) => x.track === 'V2').forEach((c) => pts.push(c.start, c.start + c.duration));
      p.texts.forEach((t) => pts.push(t.start, t.start + t.duration));
      p.music.forEach((m) => pts.push(m.start, m.start + m.duration));
      return pts;
    };
    dragRef.current = { kind, id, mode, startX, startY, orig, v1Before, moved: false, preDrag: snapshotOf(projectRef.current) };

    const onMove = (ev: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      let dt = (ev.clientX - d.startX) / zoom;
      if (Math.abs(ev.clientX - d.startX) > 2 || Math.abs(ev.clientY - d.startY) > 2) d.moved = true;
      const laneDelta = Math.round((ev.clientY - d.startY) / laneH);
      // CapCut-style magnetic snapping to playhead & other clip edges
      let snappedTo: number | null = null;
      if (snapEnabled && !isV1) {
        const thresh = 10 / zoom;
        const pts = snapPoints();
        if (mode === 'move') {
          const cs = origStart + dt;
          const ce = cs + orig.duration;
          for (const pt of pts) {
            if (Math.abs(pt - origStart) < 0.01 || Math.abs(pt - (origStart + orig.duration)) < 0.01) continue;
            if (Math.abs(cs - pt) < thresh) { dt = pt - origStart; snappedTo = pt; break; }
            if (Math.abs(ce - pt) < thresh) { dt = pt - (origStart + orig.duration); snappedTo = pt; break; }
          }
        } else if (mode === 'trimR') {
          const ce = origStart + orig.duration + dt;
          for (const pt of pts) if (Math.abs(ce - pt) < thresh) { dt = pt - (origStart + orig.duration); snappedTo = pt; break; }
        } else {
          const cs = origStart + dt;
          for (const pt of pts) if (Math.abs(cs - pt) < thresh) { dt = pt - origStart; snappedTo = pt; break; }
        }
      }
      setSnapTime(snappedTo);
      setProject((prev) => {
        const p = clone(prev);
        if (d.kind === 'clip') {
          const c = p.clips.find((x) => x.id === d.id);
          if (!c) return prev;
          if (d.mode === 'move') {
            if (c.track === 'V2') {
              c.start = Math.max(0, d.orig.start + dt);
              c.lane = Math.max(0, (d.orig.lane || 0) + laneDelta);
            } else {
              const v1 = p.clips.filter((x) => x.track === 'V1');
              const fromIdx = v1.findIndex((x) => x.id === d.id);
              const targetTime = d.v1Before + d.orig.duration / 2 + dt;
              let a2 = 0; let insert = v1.length;
              for (let i = 0; i < v1.length; i++) { if (targetTime < a2 + v1[i].duration) { insert = i; break; } a2 += v1[i].duration; }
              if (insert !== fromIdx) {
                const [moved] = v1.splice(fromIdx, 1);
                v1.splice(insert, 0, moved);
                const rest = p.clips.filter((x) => x.track !== 'V1');
                p.clips = [...v1, ...rest];
              }
            }
          } else if (d.mode === 'trimL') {
            if (c.track === 'V1') {
              const delta = Math.max(-d.orig.trimStart / d.orig.speed, Math.min(dt, d.orig.duration - 0.1));
              c.trimStart = Math.max(0, d.orig.trimStart + delta * c.speed);
              c.duration = Math.max(0.1, d.orig.duration - delta);
            } else {
              const delta = Math.max(-d.orig.trimStart / d.orig.speed, Math.min(dt, d.orig.duration - 0.1));
              c.start = Math.max(0, d.orig.start + delta);
              c.trimStart = Math.max(0, d.orig.trimStart + delta * c.speed);
              c.duration = Math.max(0.1, d.orig.duration - delta);
            }
          } else {
            c.duration = Math.max(0.1, d.orig.duration + dt);
          }
        } else if (d.kind === 'text') {
          const t = p.texts.find((x) => x.id === d.id);
          if (!t) return prev;
          if (d.mode === 'move') { t.start = Math.max(0, d.orig.start + dt); t.lane = Math.max(0, (d.orig.lane || 0) + laneDelta); }
          else if (d.mode === 'trimL') { const delta = Math.max(-d.orig.start, Math.min(dt, d.orig.duration - 0.1)); t.start = Math.max(0, d.orig.start + delta); t.duration = Math.max(0.1, d.orig.duration - delta); }
          else t.duration = Math.max(0.1, d.orig.duration + dt);
        } else {
          const m = p.music.find((x) => x.id === d.id);
          if (!m) return prev;
          if (d.mode === 'move') { m.start = Math.max(0, d.orig.start + dt); m.lane = Math.max(0, (d.orig.lane || 0) + laneDelta); }
          else if (d.mode === 'trimL') { const delta = Math.max(-d.orig.start, Math.min(dt, d.orig.duration - 0.1)); m.start = Math.max(0, d.orig.start + delta); m.duration = Math.max(0.1, d.orig.duration - delta); }
          else m.duration = Math.max(0.1, d.orig.duration + dt);
        }
        return p;
      });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setSnapTime(null);
      const d = dragRef.current;
      dragRef.current = null;
      if (d?.moved && d.preDrag) {
        setHistory((h) => [...h.slice(-59), d.preDrag]);
        setFuture([]);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const fullscreenPreview = () => {
    const el = shellRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else el.requestFullscreen?.().catch(() => showToast('Fullscreen not available here'));
  };

  // ---- Drag media cards straight onto the timeline ----
  const laneFromEvent = (target: EventTarget | null) => {
    const el = (target as HTMLElement)?.closest?.('[data-track-type]');
    return {
      type: el?.getAttribute('data-track-type') || null,
      lane: el?.getAttribute('data-lane') != null ? Number(el.getAttribute('data-lane')) : null,
    };
  };
  const timeFromClientX = (clientX: number) => {
    const inner = tlInnerRef.current;
    if (!inner) return 0;
    const rect = inner.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left - 86) / zoom);
  };
  const addAssetAtDrop = (assetId: string, atTime: number, targetType: string | null, targetLane: number | null) => {
    const asset = assetsRef.current.get(assetId);
    if (!asset) return;
    const p = clone(projectRef.current);
    const durBase = asset.duration || (asset.kind === 'image' ? 5 : 10);
    const clipDur = asset.kind === 'image' ? 5 : durBase;
    if (asset.kind === 'audio') {
      const m: MusicClip = { id: uid(), assetId, lane: 0, start: atTime, duration: durBase, volume: 0.35, fadeIn: 1, fadeOut: 2 };
      const occupied = targetLane != null && p.music.some((x) => (x.lane || 0) === targetLane && atTime < x.start + x.duration && atTime + m.duration > x.start);
      m.lane = (targetLane != null && !occupied) ? targetLane : findFreeLane(p.music, atTime, m.duration);
      p.music.push(m);
      setSelection({ kind: 'music', id: m.id });
    } else if (targetType === 'V1') {
      const clip: Clip = { id: uid(), assetId, track: 'V1', lane: 0, start: 0, trimStart: 0, duration: clipDur, speed: 1, volume: 0.9, muted: false, filter: 'none', opacity: 1, scale: 1, x: 0, y: 0, rotation: 0, flipH: false, fadeIn: 0, fadeOut: 0.4, label: asset.name };
      const v1 = p.clips.filter((c) => c.track === 'V1');
      let acc = 0; let insertIdx = v1.length;
      for (let i = 0; i < v1.length; i++) { if (atTime < acc + v1[i].duration) { insertIdx = i; break; } acc += v1[i].duration; }
      const arrIdx = insertIdx < v1.length ? p.clips.findIndex((c) => c.id === v1[insertIdx].id) : p.clips.length;
      p.clips.splice(arrIdx, 0, clip);
      setSelection({ kind: 'clip', id: clip.id });
    } else {
      const clip: Clip = { id: uid(), assetId, track: 'V2', lane: 0, start: atTime, trimStart: 0, duration: clipDur, speed: 1, volume: 0.9, muted: false, filter: 'none', opacity: 1, scale: 1, x: 0, y: 0, rotation: 0, flipH: false, fadeIn: 0, fadeOut: 0.4, label: asset.name };
      const occupied = targetType === 'V2' && targetLane != null && p.clips.some((c) => c.track === 'V2' && (c.lane || 0) === targetLane && atTime < c.start + c.duration && atTime + clipDur > c.start);
      clip.lane = (targetType === 'V2' && targetLane != null && !occupied) ? targetLane : findFreeLane(p.clips.filter((c) => c.track === 'V2'), atTime, clipDur);
      p.clips.push(clip);
      setSelection({ kind: 'clip', id: clip.id });
    }
    setHistory((h) => [...h.slice(-59), snapshotOf(projectRef.current)]);
    setFuture([]);
    setProject(p);
    showToast(asset.kind === 'audio' ? 'Music timeline pe add ho gaya' : 'Timeline pe add ho gaya — drag karke position adjust karo');
  };
  const onTlDragOver = (e: React.DragEvent) => {
    if (!dragAssetRef.current) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const { type, lane } = laneFromEvent(e.target);
    setDropPreview({ time: timeFromClientX(e.clientX), type, lane });
  };
  const onTlDrop = (e: React.DragEvent) => {
    const id = dragAssetRef.current || e.dataTransfer.getData('text/plain');
    const { type, lane } = laneFromEvent(e.target);
    const t = timeFromClientX(e.clientX);
    setDropPreview(null);
    dragAssetRef.current = null;
    if (id && assetsRef.current.has(id)) { e.preventDefault(); addAssetAtDrop(id, t, type, lane); }
  };
  const onClipDoubleClick = (e: React.MouseEvent, kind: 'clip' | 'text' | 'music', id: string, start: number, dur: number) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    splitItemAt(kind, id, start + ratio * dur);
  };
  const clipActions = (kind: 'clip' | 'text' | 'music', id: string, start: number, dur: number) => (
    <div className="clip-actions" onMouseDown={(e) => e.stopPropagation()}>
      <button title="Split karo (playhead andar hai to wahi se, warna beech se)" onClick={(e) => { e.stopPropagation(); const t = (timeRef.current > start && timeRef.current < start + dur) ? timeRef.current : start + dur / 2; splitItemAt(kind, id, t); }}><Scissors size={11} /></button>
      <button title="Delete karo" onClick={(e) => { e.stopPropagation(); deleteById(kind, id); }}><Trash2 size={11} /></button>
    </div>
  );

  const v1Clips = project.clips.filter((c) => c.track === 'V1');
  const v2Clips = project.clips.filter((c) => c.track === 'V2');
  const v2Lanes = v2Clips.reduce((mx, c) => Math.max(mx, (c.lane || 0) + 1), 1);
  const textLanes = project.texts.reduce((mx, t) => Math.max(mx, (t.lane || 0) + 1), 1);
  const musicLanes = project.music.reduce((mx, m) => Math.max(mx, (m.lane || 0) + 1), 1);

  // ---------- render ----------
  return (
    <div className="app">
      <input ref={fileInputRef} type="file" accept="video/*,image/*" multiple hidden onChange={(e) => { if (e.target.files) addAssets(e.target.files); e.target.value = ''; }} />
      <input ref={audioInputRef} type="file" accept="audio/*" multiple hidden onChange={(e) => { if (e.target.files) addAssets(e.target.files); e.target.value = ''; }} />
      <input ref={projectInputRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) loadProjectFile(f); e.target.value = ''; }} />

      {/* Top bar */}
      <header className="topbar">
        <div className="logo">
          <span className="logo-badge"><Film size={17} /></span>
          <span>CutStudio<small>YouTube Editor</small></span>
        </div>
        <input className="project-title" value={project.title} onChange={(e) => setProject((p) => ({ ...p, title: e.target.value }))} aria-label="Project title" />
        <div className="spacer" />
        <button className="icon-btn" title="Undo (Ctrl+Z)" disabled={!history.length} onClick={undo}><Undo2 size={16} /></button>
        <button className="icon-btn" title="Redo (Ctrl+Shift+Z)" disabled={!future.length} onClick={redo}><Redo2 size={16} /></button>
        <button className="btn btn-sm hide-mobile" onClick={saveProject}><Save size={14} /> Save</button>
        <button className="btn btn-sm hide-mobile" onClick={() => projectInputRef.current?.click()}><FolderOpen size={14} /> Open</button>
        <button className="btn btn-primary btn-sm" onClick={() => setExportOpen(true)}><Download size={15} /> Export</button>
      </header>

      <div className="workspace">
        {/* Icon rail */}
        <nav className="rail">
          <button className={`rail-btn ${tab === 'media' ? 'active' : ''}`} onClick={() => setTab('media')}><Upload size={19} />Media</button>
          <button className={`rail-btn ${tab === 'text' ? 'active' : ''}`} onClick={() => setTab('text')}><Type size={19} />Text</button>
          <button className={`rail-btn ${tab === 'audio' ? 'active' : ''}`} onClick={() => setTab('audio')}><Music size={19} />Audio</button>
          <button className={`rail-btn ${tab === 'filters' ? 'active' : ''}`} onClick={() => setTab('filters')}><Sparkles size={19} />Filters</button>
          <button className={`rail-btn ${tab === 'canvas' ? 'active' : ''}`} onClick={() => setTab('canvas')}><Layers size={19} />Canvas</button>
          <div style={{ flex: 1 }} />
          <button className="rail-btn" onClick={() => { setMobileView(mobileView === 'edit' ? 'preview' : 'edit'); }} style={{ display: 'none' }} aria-hidden />
        </nav>

        {/* Side panel */}
        <aside className="side-panel" style={{ display: (mobileView === 'preview') ? 'none' : undefined }}>
          {tab === 'media' && (
            <>
              <h3>Import media</h3>
              <div className="dropzone" onClick={() => fileInputRef.current?.click()}>
                <Upload size={22} style={{ margin: '0 auto' }} />
                <strong>Click to upload</strong>
                Videos & images from your computer.<br />Or drag & drop anywhere.
              </div>
              <div style={{ display: 'flex', gap: 7, marginTop: 8 }}>
                <button className="btn btn-sm" style={{ flex: 1, justifyContent: 'center' }} onClick={() => fileInputRef.current?.click()}><Plus size={14} /> Video / Photo</button>
                <button className="btn btn-sm" style={{ flex: 1, justifyContent: 'center' }} onClick={() => audioInputRef.current?.click()}><Music size={14} /> Music file</button>
              </div>
              <h3>Try a demo video</h3>
              <p className="hint-text" style={{ marginBottom: 8 }}>No video handy? Load a sample clip and start cutting instantly.</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {DEMO_VIDEOS.map((d, i) => (
                  <button key={d.url} className="preset-btn" style={{ textAlign: 'left' }} onClick={() => addDemo(i)}><Film size={13} style={{ verticalAlign: -2, marginRight: 6 }} />{d.name}</button>
                ))}
              </div>
              <h3>Your media ({assetList.length})</h3>
              <p className="hint-text" style={{ marginBottom: 8 }}>Tip: kisi card ko seedha timeline par drag karke drop karo — video V1/V2 track par, music apne audio track par wahin aayega jahan chhoda.</p>
              {assetList.length === 0 && <p className="hint-text">Nothing imported yet. Upload a video to get started.</p>}
              <div className="asset-grid">
                {assetList.map((a) => (
                  <div key={a.id} className="asset-card" draggable title="Timeline par drag karke chhodo"
                      onDragStart={(e) => { dragAssetRef.current = a.id; e.dataTransfer.setData('text/plain', a.id); e.dataTransfer.effectAllowed = 'copy'; }}
                      onDragEnd={() => { dragAssetRef.current = null; setDropPreview(null); }}>
                    <div className="asset-thumb" style={{ backgroundImage: a.thumb ? `url(${a.thumb})` : undefined, backgroundColor: '#000' }}>
                      {!a.thumb && (a.kind === 'video' ? <Film size={20} /> : a.kind === 'image' ? <ImageIcon size={20} /> : <Music size={20} />)}
                      <span className="kind">{a.kind}</span>
                    </div>
                    <div className="asset-meta">
                      <div className="name" title={a.name}>{a.name}</div>
                      <div className="dur">{a.kind === 'image' ? 'Photo' : fmtTime(a.duration)}</div>
                    </div>
                    <div className="asset-actions">
                      {a.kind !== 'audio' ? (
                        <>
                          <button className="chip-btn" onClick={() => addClipToTimeline(a.id, undefined, 'V1')}>+ Main</button>
                          <button className="chip-btn" onClick={() => addClipToTimeline(a.id, undefined, 'V2')}>+ Overlay</button>
                        </>
                      ) : (
                        <button className="chip-btn" onClick={() => addMusicToTimeline(a.id)}>+ Music track</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === 'text' && (
            <>
              <h3>Add text at playhead</h3>
              <div className="tool-row">
                {TEXT_PRESETS.map((p) => (
                  <button key={p.label} className="preset-btn" onClick={() => addText(p.patch, p.label === 'Big Title' ? 'MY AWESOME VIDEO' : p.label === 'Subtitle' ? 'Add your subtitle text here' : p.label)}>{p.label}</button>
                ))}
              </div>
              <h3>Custom text</h3>
              <button className="btn btn-accent" style={{ width: '100%', justifyContent: 'center' }} onClick={() => addText()}><Plus size={15} /> Add text</button>
              <h3>Stickers & emoji</h3>
              <p className="hint-text" style={{ marginBottom: 8 }}>Tap an emoji to drop it on the video as big text.</p>
              <div className="emoji-grid">
                {EMOJIS.map((e) => (
                  <button key={e} className="emoji-btn" onClick={() => addText({ fontSize: 0.14, bgEnabled: false, anim: 'pop' }, e)}>{e}</button>
                ))}
              </div>
              <h3>Tips</h3>
              <p className="hint-text">Select a text clip on the timeline, then style it in the right panel — color, size, background box, animation and position. Drag the text clip to move it in time.</p>
            </>
          )}

          {tab === 'audio' && (
            <>
              <h3>Background music</h3>
              <div className="dropzone" onClick={() => audioInputRef.current?.click()}>
                <Music size={22} style={{ margin: '0 auto' }} />
                <strong>Upload music (MP3)</strong>
                Plays under your video voice.
              </div>
              <h3>Your audio</h3>
              {assetList.filter((a) => a.kind === 'audio').length === 0 && <p className="hint-text">No music imported yet.</p>}
              {assetList.filter((a) => a.kind === 'audio').map((a) => (
                <button key={a.id} className="preset-btn" style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 6 }} onClick={() => addMusicToTimeline(a.id)}>
                  <Music size={13} style={{ verticalAlign: -2, marginRight: 6 }} />{a.name} · {fmtTime(a.duration)}
                </button>
              ))}
              <h3>Voice & clip audio</h3>
              <p className="hint-text">Select a video clip on the timeline to set its volume, mute it, or fade it. Music volume and fades live in the inspector too.</p>
            </>
          )}

          {tab === 'filters' && (
            <>
              <h3>Filters</h3>
              <p className="hint-text" style={{ marginBottom: 10 }}>{selClip ? 'Applies to the selected clip.' : 'Select a clip on the timeline first — or pick a filter and it applies to the selected clip.'}</p>
              <div className="filter-grid">
                {FILTERS.map((f) => (
                  <button key={f.id} className={`filter-tile ${selClip?.filter === f.id ? 'active' : ''}`} onClick={() => { if (selClip) patchClip(selClip.id, { filter: f.id }, true); else showToast('Select a clip on the timeline first'); }}>
                    <div className="sw" style={{ background: f.swatch }} />
                    <div className="fl">{f.label}</div>
                  </button>
                ))}
              </div>
            </>
          )}

          {tab === 'canvas' && (
            <>
              <h3>Video size (YouTube)</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {(Object.keys(ASPECTS) as AspectKey[]).map((k) => (
                  <button key={k} className="export-opt" style={{ borderColor: project.settings.aspect === k ? 'var(--accent)' : undefined }} onClick={() => updateProject((p) => { p.settings.aspect = k; return p; })}>
                    <span style={{ fontWeight: 800, fontSize: 15, minWidth: 52 }}>{ASPECTS[k].label}</span>
                    <span><b>{ASPECTS[k].hint === 'YouTube' ? 'YouTube video' : ASPECTS[k].hint === 'Shorts' ? 'YouTube Shorts' : ASPECTS[k].hint}</b><span>{ASPECTS[k].w} : {ASPECTS[k].h} aspect</span></span>
                    {project.settings.aspect === k && <Check size={16} style={{ marginLeft: 'auto', color: 'var(--accent2)' }} />}
                  </button>
                ))}
              </div>
              <h3>Background</h3>
              <div className="color-row">
                <input type="color" value={project.settings.bgColor} onChange={(e) => updateProject((p) => { p.settings.bgColor = e.target.value; return p; }, false)} />
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>Shows behind clips that don't fill the frame</span>
              </div>
              <h3>Shortcuts</h3>
              <p className="hint-text">Space — play/pause · ←/→ — step · Shift+←/→ — 1 second<br />S — split at playhead · Del — delete · Ctrl+Z — undo<br />Drag clip edges to trim · drag clip body to move/reorder</p>
            </>
          )}
        </aside>

        {/* Stage */}
        <section className="stage" style={{ display: undefined }}>
          <div className="preview-wrap">
            {hasClips ? (
              <div className="canvas-shell" ref={shellRef} style={{ width: aspect.w >= aspect.h ? `min(100%, calc((100vh - 380px) * ${aspect.w / aspect.h}))` : `min(calc((100vh - 380px) * ${aspect.w / aspect.h}), 100%)`, aspectRatio: `${aspect.w}/${aspect.h}` }}>
                <canvas ref={canvasRef} width={canvasW} height={canvasH} />
              </div>
            ) : (
              <div className="empty-state">
                <h2>Start your YouTube video</h2>
                <p>Upload a video from your computer, or load a demo clip. Everything edits right here in your browser — your files never leave your computer.</p>
                <div className="demo-btns">
                  <button className="btn btn-primary" style={{ justifyContent: 'center' }} onClick={() => fileInputRef.current?.click()}><Upload size={16} /> Upload my video</button>
                  <button className="btn" style={{ justifyContent: 'center' }} onClick={() => addDemo(0)}><Film size={16} /> Try demo video</button>
                </div>
              </div>
            )}
            {/* hidden canvas anchor when empty so ref exists */}
            {!hasClips && <canvas ref={canvasRef} width={canvasW} height={canvasH} style={{ display: 'none' }} />}
          </div>

          {/* Transport */}
          <div className="transport">
            <div className="timecode">{fmtTimeMs(time)} <span>/ {fmtTimeMs(duration)}</span></div>
            <button className="icon-btn" title="Back 5s" onClick={() => setTimeBoth(timeRef.current - 5)}><SkipBack size={16} /></button>
            <button className="play-btn" onClick={togglePlay} title="Play / pause (Space)">{playing ? <Pause size={19} /> : <Play size={19} style={{ marginLeft: 2 }} />}</button>
            <button className="icon-btn" title="Forward 5s" onClick={() => setTimeBoth(timeRef.current + 5)}><SkipForward size={16} /></button>
            <button className={`icon-btn ${loop ? '' : ''}`} title="Loop" style={loop ? { color: '#fff', borderColor: 'var(--accent)', background: 'var(--accent)' } : undefined} onClick={() => setLoop(!loop)}><RotateCcw size={15} /></button>
            <div className="spacer" />
            <div className="aspect-pills">
              {(Object.keys(ASPECTS) as AspectKey[]).map((k) => (
                <button key={k} className={`aspect-pill ${project.settings.aspect === k ? 'active' : ''}`} onClick={() => updateProject((p) => { p.settings.aspect = k; return p; })}>{ASPECTS[k].label}<small>{ASPECTS[k].hint}</small></button>
              ))}
            </div>
            <button className="icon-btn" title="Fullscreen preview" onClick={fullscreenPreview}><Maximize size={16} /></button>
          </div>

          {/* Timeline */}
          <div className="timeline">
            <div className="tl-toolbar">
              <button className="btn btn-sm" onClick={splitAtPlayhead}><Scissors size={14} /> Split <span style={{ opacity: .6 }}>(S)</span></button>
              <button className="btn btn-sm" onClick={duplicateSelection} disabled={!selection}><Copy size={14} /> Duplicate</button>
              <button className="btn btn-sm danger" onClick={deleteSelection} disabled={!selection}><Trash2 size={14} /> Delete</button>
              <button className="btn btn-sm" onClick={() => addText()}><Type size={14} /> Text</button>
              <div className="spacer" />
              <span style={{ fontSize: 11.5, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 5 }}><Clock size={13} /> {fmtTime(duration)}</span>
              <button className="btn btn-sm" title="Magnetic snapping on/off — clips playhead aur dusre clips ke kinaro se chipakte hain" style={snapEnabled ? { borderColor: 'var(--accent)', color: '#fff', background: 'var(--accent)' } : undefined} onClick={() => setSnapEnabled(!snapEnabled)}><Magnet size={14} /> Snap</button>
              <button className="icon-btn" title="Zoom out" onClick={() => setZoom((z) => Math.max(8, z - 6))}><ZoomOut size={15} /></button>
              <button className="icon-btn" title="Zoom in" onClick={() => setZoom((z) => Math.min(120, z + 6))}><ZoomIn size={15} /></button>
              <label style={{ fontSize: 11.5, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6 }}>Zoom
                <input type="range" min={8} max={120} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} style={{ width: 100 }} />
              </label>
            </div>
            <div className="tl-scroll" ref={tlScrollRef}>
              <div className="tl-inner" ref={tlInnerRef} style={{ width: tlWidth + 86 }} onDragOver={onTlDragOver} onDragLeave={() => setDropPreview(null)} onDrop={onTlDrop}>
                <div className="ruler" onMouseDown={onRulerScrub}>
                  {Array.from({ length: Math.ceil(duration / (zoom < 18 ? 5 : 1)) + 1 }).map((_, i) => {
                    const step = zoom < 18 ? 5 : 1;
                    const tt = i * step;
                    if (tt > duration + step) return null;
                    return <div key={i} className="ruler-tick" style={{ left: timeToX(tt) }}>{fmtTime(tt)}</div>;
                  })}
                </div>
                {/* Overlay lanes (V2, V3, ...) — har lane alag track */}
                {Array.from({ length: v2Lanes }).map((_, lane) => (
                  <div className="track-row" key={'v2-' + lane}>
                    <div className="track-label"><Layers size={13} />{lane === 0 ? 'Overlay' : 'V' + (lane + 2)}</div>
                    <div className={`track-lane${dropPreview?.type === 'V2' && dropPreview?.lane === lane ? ' drop-target' : ''}`} data-track-type="V2" data-lane={lane}>
                      {v2Clips.filter((c) => (c.lane || 0) === lane).map((c) => (
                        <div key={c.id} className={`clip clip-v2 ${selection?.kind === 'clip' && selection.id === c.id ? 'selected' : ''}`}
                          style={{ left: timeToX(c.start), width: Math.max(18, c.duration * zoom) }}
                          onMouseDown={(e) => startClipDrag(e, 'clip', c.id, 'move')}
                          onClick={() => setSelection({ kind: 'clip', id: c.id })}
                          onDoubleClick={(e) => onClipDoubleClick(e, 'clip', c.id, c.start, c.duration)}>
                          <div className="clip-label">{c.label || 'Overlay'}</div>
                          {selection?.kind === 'clip' && selection.id === c.id && clipActions('clip', c.id, c.start, c.duration)}
                          <div className="clip-handle l" onMouseDown={(e) => startClipDrag(e, 'clip', c.id, 'trimL')} />
                          <div className="clip-handle r" onMouseDown={(e) => startClipDrag(e, 'clip', c.id, 'trimR')} />
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                {/* Main video track */}
                <div className="track-row">
                  <div className="track-label"><Film size={13} /> Video</div>
                  <div className={`track-lane tall${dropPreview?.type === 'V1' ? ' drop-target' : ''}`} data-track-type="V1" data-lane={0}>
                    {(() => {
                      let acc = 0;
                      return v1Clips.map((c) => {
                        const s = acc; acc += c.duration;
                        const asset = assets.get(c.assetId);
                        return (
                          <div key={c.id} className={`clip clip-v1 ${selection?.kind === 'clip' && selection.id === c.id ? 'selected' : ''}`}
                            style={{ left: timeToX(s), width: Math.max(18, c.duration * zoom) }}
                            onMouseDown={(e) => startClipDrag(e, 'clip', c.id, 'move')}
                            onClick={() => setSelection({ kind: 'clip', id: c.id })}
                            onDoubleClick={(e) => onClipDoubleClick(e, 'clip', c.id, s, c.duration)}>
                            {asset?.thumb && <div className="clip-thumb" style={{ backgroundImage: `url(${asset.thumb})` }} />}
                            <div className="clip-label">{c.label || asset?.name || 'Clip'} · {fmtTime(c.duration)}</div>
                            {selection?.kind === 'clip' && selection.id === c.id && clipActions('clip', c.id, s, c.duration)}
                            <div className="clip-handle l" onMouseDown={(e) => startClipDrag(e, 'clip', c.id, 'trimL')} />
                            <div className="clip-handle r" onMouseDown={(e) => startClipDrag(e, 'clip', c.id, 'trimR')} />
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>
                {/* Text lanes */}
                {Array.from({ length: textLanes }).map((_, lane) => (
                  <div className="track-row" key={'tx-' + lane}>
                    <div className="track-label"><Type size={13} />{lane === 0 ? 'Text' : 'T' + (lane + 1)}</div>
                    <div className={`track-lane${dropPreview?.type === 'TEXT' && dropPreview?.lane === lane ? ' drop-target' : ''}`} data-track-type="TEXT" data-lane={lane}>
                      {project.texts.filter((t) => (t.lane || 0) === lane).map((t) => (
                        <div key={t.id} className={`clip clip-text ${selection?.kind === 'text' && selection.id === t.id ? 'selected' : ''}`}
                          style={{ left: timeToX(t.start), width: Math.max(18, t.duration * zoom) }}
                          onMouseDown={(e) => startClipDrag(e, 'text', t.id, 'move')}
                          onClick={() => setSelection({ kind: 'text', id: t.id })}
                          onDoubleClick={(e) => onClipDoubleClick(e, 'text', t.id, t.start, t.duration)}>
                          <div className="clip-label">{t.text.slice(0, 40)}</div>
                          {selection?.kind === 'text' && selection.id === t.id && clipActions('text', t.id, t.start, t.duration)}
                          <div className="clip-handle l" onMouseDown={(e) => startClipDrag(e, 'text', t.id, 'trimL')} />
                          <div className="clip-handle r" onMouseDown={(e) => startClipDrag(e, 'text', t.id, 'trimR')} />
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                {/* Audio lanes (A1, A2, ...) — har music apne track par */}
                {Array.from({ length: musicLanes }).map((_, lane) => (
                  <div className="track-row" key={'mu-' + lane}>
                    <div className="track-label"><Music size={13} />A{lane + 1}</div>
                    <div className={`track-lane${dropPreview?.type === 'AUDIO' && dropPreview?.lane === lane ? ' drop-target' : ''}`} data-track-type="AUDIO" data-lane={lane}>
                      {project.music.filter((m) => (m.lane || 0) === lane).map((m) => {
                        const a = assets.get(m.assetId);
                        return (
                          <div key={m.id} className={`clip clip-music ${selection?.kind === 'music' && selection.id === m.id ? 'selected' : ''}`}
                            style={{ left: timeToX(m.start), width: Math.max(18, m.duration * zoom) }}
                            onMouseDown={(e) => startClipDrag(e, 'music', m.id, 'move')}
                            onClick={() => setSelection({ kind: 'music', id: m.id })}
                            onDoubleClick={(e) => onClipDoubleClick(e, 'music', m.id, m.start, m.duration)}>
                            <div className="wave-bars">{waveBars(m.id, Math.max(30, m.duration * zoom))}</div>
                            <div className="clip-label">{a?.name || 'Music'}</div>
                            {selection?.kind === 'music' && selection.id === m.id && clipActions('music', m.id, m.start, m.duration)}
                            <div className="clip-handle l" onMouseDown={(e) => startClipDrag(e, 'music', m.id, 'trimL')} />
                            <div className="clip-handle r" onMouseDown={(e) => startClipDrag(e, 'music', m.id, 'trimR')} />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
                {!hasClips && project.texts.length === 0 && <div className="tl-empty">Your timeline is empty — upload a video above to begin.</div>}
                {snapTime != null && <div className="snap-line" style={{ left: 86 + timeToX(snapTime) }} />}
                {dropPreview && <div className="drop-line" style={{ left: 86 + timeToX(dropPreview.time) }} />}
                <div className="playhead" style={{ left: 86 + timeToX(time) }} />
              </div>
            </div>
          </div>
        </section>

        {/* Inspector */}
        <aside className="inspector" style={{ display: (mobileView === 'preview') ? 'none' : undefined }}>
          {!selection && (
            <>
              <h3>Project</h3>
              <div className="kv"><span>Size</span><b>{ASPECTS[project.settings.aspect].label}</b></div>
              <div className="kv"><span>Duration</span><b>{fmtTimeMs(duration)}</b></div>
              <div className="kv"><span>Video clips</span><b>{project.clips.length}</b></div>
              <div className="kv"><span>Text overlays</span><b>{project.texts.length}</b></div>
              <div className="kv"><span>Music tracks</span><b>{project.music.length}</b></div>
              <h3>Quick actions</h3>
              <div className="insp-actions">
                <button className="btn btn-sm" onClick={() => fileInputRef.current?.click()}><Plus size={13} /> Add video</button>
                <button className="btn btn-sm" onClick={() => addText()}><Type size={13} /> Add text</button>
                <button className="btn btn-sm" onClick={() => audioInputRef.current?.click()}><Music size={13} /> Add music</button>
                <button className="btn btn-sm" onClick={() => setExportOpen(true)}><Download size={13} /> Export</button>
              </div>
              <h3>How to edit</h3>
              <p className="hint-text">1. Add clips to the timeline.<br />2. Click a clip, then trim its edges or split with S.<br />3. Select a clip to change speed, filters and volume.<br />4. Add text & music, then Export for YouTube.</p>
            </>
          )}

          {selClip && (
            <>
              <h3>Clip settings</h3>
              <div className="kv"><span>Source</span><b style={{ maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{assets.get(selClip.assetId)?.name}</b></div>
              <div className="kv"><span>Timeline</span><b>{selClip.track === 'V1' ? `${fmtTime(clipStart(selClip, v1Clips))} → ${fmtTime(clipStart(selClip, v1Clips) + selClip.duration)}` : `${fmtTime(selClip.start)} → ${fmtTime(selClip.start + selClip.duration)}`}</b></div>
              <div className="field" style={{ marginTop: 12 }}>
                <label>Speed <b>{selClip.speed.toFixed(2)}×</b></label>
                <input type="range" min={0.25} max={3} step={0.05} value={selClip.speed} onChange={(e) => patchClip(selClip.id, { speed: Number(e.target.value) })} />
                <div className="seg" style={{ marginTop: 4 }}>
                  {[0.5, 1, 1.5, 2].map((s) => <button key={s} className={selClip.speed === s ? 'active' : ''} onClick={() => patchClip(selClip.id, { speed: s }, true)}>{s}×</button>)}
                </div>
              </div>
              <div className="field">
                <label><span style={{ display: 'flex', gap: 5, alignItems: 'center' }}><Volume2 size={13} /> Volume</span> <b>{Math.round(selClip.volume * 100)}%</b></label>
                <input type="range" min={0} max={1} step={0.01} value={selClip.volume} onChange={(e) => patchClip(selClip.id, { volume: Number(e.target.value) })} />
              </div>
              <div className="switch-row"><span>Mute clip audio</span><button className={`toggle ${selClip.muted ? 'on' : ''}`} onClick={() => patchClip(selClip.id, { muted: !selClip.muted }, true)} /></div>
              <div className="field">
                <label>Filter</label>
                <div className="filter-grid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
                  {FILTERS.map((f) => (
                    <button key={f.id} className={`filter-tile ${selClip.filter === f.id ? 'active' : ''}`} onClick={() => patchClip(selClip.id, { filter: f.id }, true)}>
                      <div className="sw" style={{ background: f.swatch, height: 26 }} /><div className="fl">{f.label}</div>
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <label>Opacity <b>{Math.round(selClip.opacity * 100)}%</b></label>
                <input type="range" min={0.1} max={1} step={0.01} value={selClip.opacity} onChange={(e) => patchClip(selClip.id, { opacity: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>Zoom / scale <b>{selClip.scale.toFixed(2)}×</b></label>
                <input type="range" min={0.3} max={3} step={0.05} value={selClip.scale} onChange={(e) => patchClip(selClip.id, { scale: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>Position X <b>{selClip.x.toFixed(2)}</b></label>
                <input type="range" min={-0.5} max={0.5} step={0.01} value={selClip.x} onChange={(e) => patchClip(selClip.id, { x: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>Position Y <b>{selClip.y.toFixed(2)}</b></label>
                <input type="range" min={-0.5} max={0.5} step={0.01} value={selClip.y} onChange={(e) => patchClip(selClip.id, { y: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>Rotation <b>{selClip.rotation}°</b></label>
                <input type="range" min={-45} max={45} step={1} value={selClip.rotation} onChange={(e) => patchClip(selClip.id, { rotation: Number(e.target.value) })} />
              </div>
              <div className="switch-row"><span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><FlipHorizontal2 size={14} /> Flip horizontal</span><button className={`toggle ${selClip.flipH ? 'on' : ''}`} onClick={() => patchClip(selClip.id, { flipH: !selClip.flipH }, true)} /></div>
              <div className="field">
                <label>Fade in <b>{selClip.fadeIn.toFixed(1)}s</b></label>
                <input type="range" min={0} max={3} step={0.1} value={selClip.fadeIn} onChange={(e) => patchClip(selClip.id, { fadeIn: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>Fade out <b>{selClip.fadeOut.toFixed(1)}s</b></label>
                <input type="range" min={0} max={3} step={0.1} value={selClip.fadeOut} onChange={(e) => patchClip(selClip.id, { fadeOut: Number(e.target.value) })} />
              </div>
              <div className="insp-actions">
                <button className="btn btn-sm" onClick={() => patchClip(selClip.id, { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, true)}><RotateCcw size={13} /> Reset frame</button>
                <button className="btn btn-sm danger" onClick={deleteSelection}><Trash2 size={13} /> Delete clip</button>
              </div>
            </>
          )}

          {selText && (
            <>
              <h3>Text settings</h3>
              <div className="kv"><span>Track</span><b>T{(selText.lane || 0) + 1}</b></div>
              <div className="field">
                <label>Text</label>
                <textarea value={selText.text} onChange={(e) => patchText(selText.id, { text: e.target.value })} rows={3} />
              </div>
              <div className="field">
                <label>Font</label>
                <select value={selText.fontFamily} onChange={(e) => patchText(selText.id, { fontFamily: e.target.value }, true)}>
                  {FONT_OPTIONS.map((f) => <option key={f} value={f}>{f.split(',')[0].replace(/"/g, '')}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Size <b>{Math.round(selText.fontSize * 1000) / 10}%</b></label>
                <input type="range" min={0.015} max={0.2} step={0.002} value={selText.fontSize} onChange={(e) => patchText(selText.id, { fontSize: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>Text color</label>
                <div className="color-row">
                  <input type="color" value={selText.color} onChange={(e) => patchText(selText.id, { color: e.target.value })} />
                  <input type="text" value={selText.color} onChange={(e) => patchText(selText.id, { color: e.target.value })} />
                </div>
              </div>
              <div className="switch-row"><span>Background box</span><button className={`toggle ${selText.bgEnabled ? 'on' : ''}`} onClick={() => patchText(selText.id, { bgEnabled: !selText.bgEnabled }, true)} /></div>
              {selText.bgEnabled && (
                <div className="field">
                  <label>Box color</label>
                  <div className="color-row">
                    <input type="color" value={selText.bgColor} onChange={(e) => patchText(selText.id, { bgColor: e.target.value })} />
                    <input type="text" value={selText.bgColor} onChange={(e) => patchText(selText.id, { bgColor: e.target.value })} />
                  </div>
                </div>
              )}
              <div className="switch-row"><span>Bold</span><button className={`toggle ${selText.bold ? 'on' : ''}`} onClick={() => patchText(selText.id, { bold: !selText.bold }, true)} /></div>
              <div className="switch-row"><span>Italic</span><button className={`toggle ${selText.italic ? 'on' : ''}`} onClick={() => patchText(selText.id, { italic: !selText.italic }, true)} /></div>
              <div className="field">
                <label>Align</label>
                <div className="seg">
                  {(['left', 'center', 'right'] as const).map((a) => <button key={a} className={selText.align === a ? 'active' : ''} onClick={() => patchText(selText.id, { align: a }, true)}>{a}</button>)}
                </div>
              </div>
              <div className="field">
                <label>Animation</label>
                <div className="seg">
                  {(['none', 'fade', 'pop', 'slide'] as const).map((a) => <button key={a} className={selText.anim === a ? 'active' : ''} onClick={() => patchText(selText.id, { anim: a }, true)}>{a}</button>)}
                </div>
              </div>
              <div className="field">
                <label>Horizontal <b>{selText.x.toFixed(2)}</b></label>
                <input type="range" min={0.05} max={0.95} step={0.01} value={selText.x} onChange={(e) => patchText(selText.id, { x: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>Vertical <b>{selText.y.toFixed(2)}</b></label>
                <input type="range" min={0.05} max={0.95} step={0.01} value={selText.y} onChange={(e) => patchText(selText.id, { y: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>Opacity <b>{Math.round(selText.opacity * 100)}%</b></label>
                <input type="range" min={0.1} max={1} step={0.01} value={selText.opacity} onChange={(e) => patchText(selText.id, { opacity: Number(e.target.value) })} />
              </div>
              <div className="insp-actions">
                <button className="btn btn-sm" onClick={() => patchText(selText.id, { x: 0.5, y: 0.5, rotation: 0 }, true)}><RotateCcw size={13} /> Center</button>
                <button className="btn btn-sm danger" onClick={deleteSelection}><Trash2 size={13} /> Delete text</button>
              </div>
            </>
          )}

          {selMusic && (
            <>
              <h3>Music settings</h3>
              <div className="kv"><span>Track</span><b style={{ maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{assets.get(selMusic.assetId)?.name}</b></div>
              <div className="kv"><span>Track</span><b>A{(selMusic.lane || 0) + 1}</b></div>
              <div className="field" style={{ marginTop: 12 }}>
                <label><span style={{ display: 'flex', gap: 5, alignItems: 'center' }}><Volume2 size={13} /> Music volume</span> <b>{Math.round(selMusic.volume * 100)}%</b></label>
                <input type="range" min={0} max={1} step={0.01} value={selMusic.volume} onChange={(e) => patchMusic(selMusic.id, { volume: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>Fade in <b>{selMusic.fadeIn.toFixed(1)}s</b></label>
                <input type="range" min={0} max={5} step={0.1} value={selMusic.fadeIn} onChange={(e) => patchMusic(selMusic.id, { fadeIn: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>Fade out <b>{selMusic.fadeOut.toFixed(1)}s</b></label>
                <input type="range" min={0} max={5} step={0.1} value={selMusic.fadeOut} onChange={(e) => patchMusic(selMusic.id, { fadeOut: Number(e.target.value) })} />
              </div>
              <p className="hint-text">Drag this music clip left/right to reposition it; drag its edges to trim.</p>
              <button className="btn btn-sm danger" style={{ width: '100%', justifyContent: 'center', marginTop: 10 }} onClick={deleteSelection}><Trash2 size={13} /> Delete music</button>
            </>
          )}

          <h3 style={{ marginTop: 22 }}>Playback</h3>
          <p className="hint-text">Space plays/pauses. Click the ruler to jump. Shift+arrows jump 1 second.</p>
          <div className="insp-actions" style={{ marginTop: 8 }}>
            <button className="btn btn-sm" onClick={() => setLoop(!loop)}>{loop ? <Check size={13} /> : <RotateCcw size={13} />} Loop</button>
            <button className="btn btn-sm" onClick={() => { setTimeBoth(0); }}><SkipBack size={13} /> Start</button>
          </div>
        </aside>
      </div>

      {/* Export modal */}
      {exportOpen && (
        <div className="overlay" onClick={() => setExportOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <h2>Export for YouTube</h2>
                <p style={{ marginBottom: 0 }}>{project.title} · {fmtTime(duration)} · {ASPECTS[project.settings.aspect].label}</p>
              </div>
              <button className="icon-btn" onClick={() => setExportOpen(false)}><X size={16} /></button>
            </div>
            <div style={{ marginTop: 16 }}>
              <button className="export-opt" onClick={() => runExport('1080p')}>
                <Download size={18} style={{ color: 'var(--accent2)' }} />
                <span><b>1080p Full HD</b><span>Best quality for YouTube · {exportSize(project.settings.aspect, '1080p').w}×{exportSize(project.settings.aspect, '1080p').h}</span></span>
              </button>
              <button className="export-opt" onClick={() => runExport('720p')}>
                <Download size={18} style={{ color: 'var(--accent2)' }} />
                <span><b>720p HD</b><span>Faster export, smaller file · {exportSize(project.settings.aspect, '720p').w}×{exportSize(project.settings.aspect, '720p').h}</span></span>
              </button>
            </div>
            <p>Renders in real time on your computer (a 1-minute video takes ~1 minute). Audio from your clips and music is mixed in. No watermark.</p>
          </div>
        </div>
      )}

      {exporting && (
        <div className="overlay">
          <div className="modal">
            <h2>{exporting.done ? 'Export complete' : 'Rendering your video…'}</h2>
            <p>{exporting.done || 'Keep this tab open while it renders. Your video will download automatically when done.'}</p>
            <div className="progress-track"><div className="progress-bar" style={{ width: `${exporting.pct}%` }} /></div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 12, color: 'var(--muted)' }}>
              <span>{exporting.pct}%</span><span>{fmtTime(duration)}</span>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
              {!exporting.done && <button className="btn btn-sm danger" onClick={() => { exportCancelRef.current.cancelled = true; setExporting(null); showToast('Export cancelled'); }}>Cancel</button>}
              {exporting.done && <button className="btn btn-primary btn-sm" onClick={() => setExporting(null)}>Done</button>}
            </div>
          </div>
        </div>
      )}

      {draggingFiles && <div className="drag-overlay">Drop files to import</div>}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
