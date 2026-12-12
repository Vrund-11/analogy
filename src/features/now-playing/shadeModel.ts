import type { NowPlaying } from "../../platform/media/types.ts";

export type ShadeTrack = { title: string; artist: string; cover?: string };
export type ShadeState = { track?: ShadeTrack | null; playing?: boolean; positionMs?: number; durationMs?: number; canSeek?: boolean; hasNext?: boolean; shuffle?: string; repeat?: string; volume?: number };
export type ShadeSearch = { list: number; tracks?: ShadeTrack[] };
export type ShadeCommand = { cmd: "toggle" | "prev" | "next" | "shuffle" | "repeat" } | { cmd: "seek"; ms: number } | { cmd: "volume"; value: number } | { cmd: "playList" | "enqueue" | "playNext"; list: number; index: number };

export function shadeNowPlaying(s: ShadeState, artwork: string | null, now: number): NowPlaying | null {
  if (!s.track?.title) return null;
  const seconds = (v: number | undefined) => typeof v === "number" && Number.isFinite(v) ? Math.max(0, v / 1000) : 0;
  const duration = seconds(s.durationMs);
  const position = seconds(s.positionMs);
  return {
    title: s.track.title, artist: s.track.artist || "", artwork, accent: "#c1a3ff",
    isPlaying: !!s.playing, position: duration ? Math.min(position, duration) : position, duration,
    canSeek: !!s.canSeek && duration > 0, updatedAt: now, appId: "ShadeTube.exe",
    shuffle: s.shuffle == null ? null : s.shuffle !== "off",
    repeat: s.repeat == null ? null : s.repeat === "one" ? "track" : s.repeat === "off" ? "none" : "list",
    sources: [{ appId: "ShadeTube.exe", isPlaying: !!s.playing }],
  };
}
