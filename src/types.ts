export type AssetKind = 'video' | 'image' | 'audio';

export interface MediaAsset {
  id: string;
  kind: AssetKind;
  name: string;
  url: string;
  duration: number; // seconds (0 for image)
  thumb?: string;
  width?: number;
  height?: number;
}

export interface Clip {
  id: string;
  assetId: string;
  track: 'V1' | 'V2';
  lane: number; // V2 lane index (0 = first overlay track)
  start: number; // timeline start (only used for V2; V1 is computed)
  trimStart: number; // source offset seconds
  duration: number; // timeline duration seconds
  speed: number;
  volume: number; // 0-1
  muted: boolean;
  filter: string;
  opacity: number; // 0-1
  scale: number; // 1 = fit
  x: number; // -0.5..0.5 relative
  y: number;
  rotation: number; // degrees
  flipH: boolean;
  fadeIn: number; // seconds
  fadeOut: number;
  label?: string;
}

export interface TextOverlay {
  id: string;
  lane: number;
  text: string;
  start: number;
  duration: number;
  x: number; // 0..1 center
  y: number; // 0..1 center
  fontSize: number; // relative to canvas width (0.02..0.2)
  color: string;
  bgEnabled: boolean;
  bgColor: string;
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  fontFamily: string;
  anim: 'none' | 'fade' | 'pop' | 'slide';
  opacity: number;
  rotation: number;
}

export interface MusicClip {
  id: string;
  lane: number;
  assetId: string;
  start: number;
  duration: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
}

export type AspectKey = '16:9' | '9:16' | '1:1' | '4:5' | '21:9';

export interface ProjectSettings {
  aspect: AspectKey;
  bgColor: string;
}

export interface ProjectState {
  clips: Clip[];
  texts: TextOverlay[];
  music: MusicClip[];
  settings: ProjectSettings;
  title: string;
}

export const ASPECTS: Record<AspectKey, { w: number; h: number; label: string; hint: string }> = {
  '16:9': { w: 16, h: 9, label: '16:9', hint: 'YouTube' },
  '9:16': { w: 9, h: 16, label: '9:16', hint: 'Shorts' },
  '1:1': { w: 1, h: 1, label: '1:1', hint: 'Square' },
  '4:5': { w: 4, h: 5, label: '4:5', hint: 'Feed' },
  '21:9': { w: 21, h: 9, label: '21:9', hint: 'Cinema' },
};

export const FILTERS: { id: string; label: string; css: string; swatch: string }[] = [
  { id: 'none', label: 'None', css: 'none', swatch: 'linear-gradient(135deg,#9aa0a6,#5f6368)' },
  { id: 'vivid', label: 'Vivid', css: 'saturate(1.5) contrast(1.12)', swatch: 'linear-gradient(135deg,#ff5f6d,#ffc371)' },
  { id: 'warm', label: 'Warm', css: 'sepia(0.35) saturate(1.2) brightness(1.05)', swatch: 'linear-gradient(135deg,#f6d365,#fda085)' },
  { id: 'cool', label: 'Cool', css: 'hue-rotate(18deg) saturate(1.1) brightness(1.02)', swatch: 'linear-gradient(135deg,#89f7fe,#66a6ff)' },
  { id: 'mono', label: 'Mono', css: 'grayscale(1) contrast(1.15)', swatch: 'linear-gradient(135deg,#e8e8e8,#3a3a3a)' },
  { id: 'vintage', label: 'Vintage', css: 'sepia(0.6) contrast(0.95) brightness(0.95) saturate(0.8)', swatch: 'linear-gradient(135deg,#d4a373,#8b5e34)' },
  { id: 'dramatic', label: 'Dramatic', css: 'contrast(1.35) brightness(0.92) saturate(1.25)', swatch: 'linear-gradient(135deg,#232526,#ff512f)' },
  { id: 'soft', label: 'Soft', css: 'brightness(1.1) contrast(0.88) saturate(0.9)', swatch: 'linear-gradient(135deg,#fddb92,#d1fdff)' },
  { id: 'noir', label: 'Noir', css: 'grayscale(1) contrast(1.5) brightness(0.85)', swatch: 'linear-gradient(135deg,#000,#666)' },
  { id: 'neon', label: 'Neon Pop', css: 'saturate(2) contrast(1.25) hue-rotate(-8deg)', swatch: 'linear-gradient(135deg,#00f5a0,#00d9f5)' },
];

export const TEXT_PRESETS: { label: string; patch: Partial<TextOverlay> }[] = [
  { label: 'Big Title', patch: { fontSize: 0.085, bold: true, color: '#ffffff', bgEnabled: false, y: 0.5, anim: 'pop' } },
  { label: 'Subtitle', patch: { fontSize: 0.038, bold: false, color: '#ffffff', bgEnabled: true, bgColor: '#000000', y: 0.86, anim: 'fade' } },
  { label: 'Caption Box', patch: { fontSize: 0.045, bold: true, color: '#000000', bgEnabled: true, bgColor: '#ffe45e', y: 0.82, anim: 'pop' } },
  { label: 'Lower Third', patch: { fontSize: 0.04, bold: true, color: '#ffffff', bgEnabled: true, bgColor: '#7c3aed', y: 0.78, align: 'left', x: 0.14, anim: 'slide' } },
  { label: 'Neon Glow', patch: { fontSize: 0.08, bold: true, color: '#39ff88', bgEnabled: false, y: 0.3, anim: 'fade' } },
  { label: 'Minimal', patch: { fontSize: 0.05, bold: false, color: '#ffffff', bgEnabled: false, y: 0.5, anim: 'none' } },
];

export const EMOJIS = ['🔥', '❤️', '😂', '👍', '🎉', '⭐', '💯', '🚀', '👀', '🙏', '💪', '🎬', '📸', '✨', '⚡', '🏆', '😍', '🤯', '👇', '✅'];

export const FONT_OPTIONS = ['Inter, Arial, sans-serif', 'Georgia, serif', 'Impact, Haettenschweiler, sans-serif', '"Comic Sans MS", cursive', '"Courier New", monospace', 'Verdana, sans-serif'];

export const DEMO_VIDEOS = [
  { url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4', name: 'Big Buck Bunny (demo)' },
  { url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4', name: 'For Bigger Blazes (demo)' },
  { url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4', name: 'For Bigger Escapes (demo)' },
];

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export function fmtTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function fmtTimeMs(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec % 1) * 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/** Timeline start of a clip (V1 sequential, V2 manual). */
export function clipStart(clip: Clip, v1Clips: Clip[]): number {
  if (clip.track === 'V2') return clip.start;
  let acc = 0;
  for (const c of v1Clips) {
    if (c.id === clip.id) return acc;
    acc += c.duration;
  }
  return 0;
}

export function totalDuration(clips: Clip[], texts: TextOverlay[], music: MusicClip[]): number {
  let end = 0;
  let acc = 0;
  for (const c of clips) {
    if (c.track === 'V1') {
      end = Math.max(end, acc + c.duration);
      acc += c.duration;
    } else {
      end = Math.max(end, c.start + c.duration);
    }
  }
  for (const t of texts) end = Math.max(end, t.start + t.duration);
  for (const m of music) end = Math.max(end, m.start + m.duration);
  return Math.max(end, 0.1);
}

/** Smallest lane index with no overlap at [start, start+dur). This is what
 *  keeps a second music/text/overlay clip on its OWN track instead of
 *  landing on top of the first one. */
export function findFreeLane<T extends { start: number; duration: number; lane?: number }>(
  items: T[], start: number, dur: number
): number {
  let lane = 0;
  while (true) {
    const conflict = items.some(
      (i) => (i.lane || 0) === lane && start < i.start + i.duration && start + dur > i.start
    );
    if (!conflict) return lane;
    lane++;
  }
}

export function emptyProject(): ProjectState {
  return {
    clips: [],
    texts: [],
    music: [],
    settings: { aspect: '16:9', bgColor: '#000000' },
    title: 'My YouTube Video',
  };
}
