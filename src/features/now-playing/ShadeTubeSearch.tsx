import { useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { MusicNoteSimple, Pause, Play, Repeat, Shuffle, SkipBack, SkipForward } from "../../ui/iconset";
import { isNative, keyboardFocus } from "../../platform/native";
import { holdOpen } from "../../notch/useNotchState";
import { LyricsPanel } from "./LyricsPanel";
import { shadeNowPlaying, type ShadeCommand, type ShadeSearch, type ShadeState } from "./shadeModel";

const pill = "pressable pressable-fill rounded-full bg-fill-2 px-3 py-1 text-caption font-medium";
const field = "min-w-0 flex-1 rounded-xl bg-fill-2 px-3 py-2 text-body text-label outline-none focus:ring-1 focus:ring-primary";
const glyph = "pressable pressable-fill flex size-8 shrink-0 items-center justify-center rounded-full text-label";

export function ShadeTubeSearch({ fallback }: { fallback: ReactNode }) {
  const [paired, setPaired] = useState(false);
  const [online, setOnline] = useState(false);
  const [windows, setWindows] = useState(false);
  const [pairOpen, setPairOpen] = useState(false);
  const [port, setPort] = useState("48484");
  const [secret, setSecret] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ShadeSearch | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [sample, setSample] = useState<{ state: ShadeState; at: number; lyricLine?: string } | null>(null);
  const [cover, setCover] = useState<{ path: string; data: string } | null>(null);
  const [revision, refresh] = useState(0);
  const [focus, setFocus] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  const [volume, setVolume] = useState<number | null>(null);
  const searchGeneration = useRef(0);
  const commandBusy = useRef(false);
  useEffect(() => {
    if (!isNative) return;
    let live = true;
    void invoke<boolean>("shadetube_paired").then(v => { if (live) setPaired(v); }).catch(() => {});
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (!paired || windows || pairOpen) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await invoke<{ state: ShadeState; positionFresh?: boolean; lyricLine?: string }>("shadetube_state");
        if (!response.state) throw new Error("Invalid ShadeTube state");
        if (live) {
          setSample(prev => {
            const sameClock = prev && prev.state.track?.title === response.state.track?.title && prev.state.track?.artist === response.state.track?.artist && prev.state.playing === response.state.playing && prev.state.durationMs === response.state.durationMs;
            return !response.positionFresh && sameClock ? { state: { ...response.state, positionMs: prev.state.positionMs }, at: prev.at, lyricLine: prev.lyricLine } : { state: response.state, at: performance.now(), lyricLine: response.lyricLine };
          });
          setOnline(true);
        }
      } catch (e) {
        if (live) { setOnline(false); setSample(null); setNotice(String(e)); }
      } finally {
        if (live) timer = setTimeout(poll, 1800);
      }
    };
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [paired, windows, pairOpen, revision]);
  const path = sample?.state.track?.cover || "";
  useEffect(() => {
    let live = true;
    if (!path) { setCover(null); return; }
    void invoke<string>("shadetube_cover", { path }).then(data => {
      if (live) setCover({ path, data });
    }).catch(() => { if (live) setCover(null); });
    return () => { live = false; };
  }, [path]);
  useEffect(() => {
    if (!focus) return;
    holdOpen(true);
    return () => holdOpen(false);
  }, [focus]);
  const pair = async () => {
    setBusy(true); setNotice("");
    try {
      // Accept the secret alone or the QR/link copied from ShadeTube; never send a caller-provided host.
      const code = secret.trim().match(/#p=([^\s&]+)/)?.[1] ?? secret.trim();
      let selectedPort = Number(port);
      try { const link = new URL(secret.trim()); if (link.port) selectedPort = Number(link.port); } catch { /* raw pairing secret */ }
      await invoke("shadetube_pair", { port: selectedPort, secret: code });
      setResults(null); setSample(null); setCover(null);
      setPaired(true); setWindows(false); setPairOpen(false); refresh(v => v + 1);
    } catch (e) { setNotice(String(e)); }
    finally { setSecret(""); setBusy(false); setFocus(false); }
  };
  const send = async (command: ShadeCommand) => {
    if (commandBusy.current) return;
    commandBusy.current = true;
    setNotice("");
    try { await invoke("shadetube_command", { command }); refresh(v => v + 1); }
    catch (e) { setNotice(String(e)); }
    finally { commandBusy.current = false; }
  };
  const search = async () => {
    const q = query.trim();
    if (!q) return;
    const generation = ++searchGeneration.current;
    setBusy(true); setNotice(""); setResults(null);
    try {
      const data = await invoke<ShadeSearch>("shadetube_search", { query: q });
      if (generation === searchGeneration.current) setResults(data);
    } catch (e) { if (generation === searchGeneration.current) setNotice(String(e)); }
    finally { if (generation === searchGeneration.current) setBusy(false); }
  };
  if (!isNative) return <>{fallback}</>;
  const state = sample?.state;
  const np = sample && shadeNowPlaying(sample.state, cover?.path === path ? cover.data : null, sample.at);
  const seek = (seconds: number) => void send({ cmd: "seek", ms: Math.round(seconds * 1000) });
  const time = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  const active = paired && online && !windows && !pairOpen;

  return <div className="flex h-full min-h-0 flex-col" onPointerDownCapture={e => { if (e.target instanceof HTMLInputElement) keyboardFocus(true); }} onFocusCapture={e => { if (e.target instanceof HTMLInputElement) setFocus(true); }} onBlurCapture={e => { if (!(e.relatedTarget instanceof HTMLInputElement)) setFocus(false); }}>
    <div className="flex shrink-0 items-center justify-between gap-2 px-5 pb-1">
      <span className="text-caption font-semibold text-label-2">ShadeTube · {active ? "Connected" : paired ? "Offline / Windows media" : "Not paired"}</span>
      <div className="flex gap-1">
        <button className={pill} onClick={() => { setPairOpen(v => !v); setWindows(false); setNotice(""); }}>{pairOpen ? "Cancel" : paired ? "Pair again" : "Connect"}</button>
        <button className={pill} onClick={() => { setWindows(v => !v); setPairOpen(false); }}>{windows ? "ShadeTube" : "Windows media"}</button>
      </div>
    </div>
    {pairOpen ? <form className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-5 py-2" onSubmit={e => { e.preventDefault(); void pair(); }}>
      <p className="text-body text-label-2">Open ShadeTube, enable its phone remote in Settings, and copy the pairing link or code. Pair this notch once to control music.</p>
      <label className="flex items-center gap-2 text-caption">Remote port <input className={field} type="number" min={48484} max={48493} value={port} onChange={e => setPort(e.target.value)} required /></label>
      <input className={field + " shrink-0"} type="password" autoComplete="off" placeholder="Pairing link or secret" value={secret} onChange={e => setSecret(e.target.value)} required />
      <div className="flex gap-2"><button type="submit" className={pill} disabled={busy || !secret.trim()}>{busy ? "Connecting…" : "Pair ShadeTube"}</button>
      {paired && <button type="button" className={pill} disabled={busy} onClick={async () => { setBusy(true); try { await invoke("shadetube_unpair"); setPaired(false); setOnline(false); setSample(null); } catch(e) { setNotice(String(e)); } finally { setBusy(false); } }}>Unpair</button>}</div>
      {notice && <p role="status" className="text-caption text-label-2">{notice}</p>}
    </form> : !active ? <div className="flex min-h-0 flex-1 flex-col">
      {notice && !windows && <p className="px-5 text-caption text-label-3" role="status">{notice}</p>}
      <div className="min-h-0 flex-1">{fallback}</div>
    </div> : <div className="grid min-h-0 flex-1 grid-cols-2 gap-3 px-5 pb-3 pt-1">
      <div className="flex min-h-0 min-w-0 flex-col gap-2">
        <form className="flex shrink-0 gap-1" onSubmit={e => { e.preventDefault(); void search(); }}>
          <input className={field} placeholder="Search songs or artists" aria-label="Search ShadeTube" maxLength={150} value={query} onChange={e => setQuery(e.target.value)} />
          <button className={pill} disabled={busy || !query.trim()}>{busy ? "…" : "Search"}</button>
        </form>
        {np ? <>
          <div className="flex shrink-0 items-center gap-2">
            {np.artwork ? <img className="size-12 shrink-0 rounded-xl object-cover" src={np.artwork} alt="" /> : <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-fill-2"><MusicNoteSimple size={22} /></span>}
            <div className="min-w-0"><p className="truncate text-title font-semibold">{np.title}</p><p className="truncate text-caption text-label-2">{np.artist}</p></div>
          </div>
          <input className="w-full shrink-0 accent-current" aria-label="Playback position" type="range" min={0} max={Math.max(1,np.duration)} step={0.1} value={scrub ?? np.position} disabled={!np.canSeek} onPointerDown={() => setScrub(np.position)} onChange={e => setScrub(Number(e.target.value))} onPointerUp={e => { seek(Number(e.currentTarget.value)); setScrub(null); }} onKeyUp={e => { seek(Number(e.currentTarget.value)); setScrub(null); }} onPointerCancel={() => setScrub(null)} />
          <div className="flex shrink-0 items-center justify-between gap-2 text-caption text-label-3 tabular-nums"><span>{time(scrub ?? np.position)} / {time(np.duration)}</span><label className="flex min-w-0 items-center gap-1">Vol <input className="w-16 accent-current" aria-label="ShadeTube volume" type="range" min={0} max={1} step={0.02} value={volume ?? state?.volume ?? 0} onChange={e => setVolume(Number(e.target.value))} onPointerUp={e => { void send({cmd:"volume",value:Number(e.currentTarget.value)}); setVolume(null); }} onKeyUp={e => { void send({cmd:"volume",value:Number(e.currentTarget.value)}); setVolume(null); }} onPointerCancel={() => setVolume(null)} /></label></div>
          <div className="flex shrink-0 items-center justify-center gap-2">
            <button className={glyph} aria-label="Shuffle" aria-pressed={!!np.shuffle} onClick={() => void send({cmd:"shuffle"})}><Shuffle size={15} /></button>
            <button className={glyph} aria-label="Previous" onClick={() => void send({cmd:"prev"})}><SkipBack size={20} weight="fill" /></button>
            <button className={glyph + " bg-primary text-on-primary"} aria-label={np.isPlaying ? "Pause" : "Play"} onClick={() => void send({cmd:"toggle"})}>{np.isPlaying ? <Pause size={20} weight="fill" /> : <Play size={20} weight="fill" />}</button>
            <button className={glyph} aria-label="Next" disabled={state?.hasNext === false} onClick={() => void send({cmd:"next"})}><SkipForward size={20} weight="fill" /></button>
            <button className={glyph} aria-label="Repeat" aria-pressed={np.repeat !== "none" && np.repeat !== null} onClick={() => void send({cmd:"repeat"})}><Repeat size={15} /></button>
          </div>
        </> : <p className="shrink-0 text-caption text-label-2">Search and play any song to get started.</p>}
        {notice && <p role="status" className="text-caption text-label-2">{notice}</p>}
        <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
          {results && (results.tracks?.length ? results.tracks.map((tr,index) => <div key={index} className="flex items-center gap-1 rounded-xl hover:bg-fill-2">
            <button className="min-w-0 flex-1 px-2 py-1 text-start" title="Play song" onClick={() => void send({cmd:"playList",list:results.list,index})}><div className="truncate text-body font-medium">{tr.title}</div><div className="truncate text-caption text-label-3">{tr.artist}</div></button>
            <button className={pill} title="Add to queue" onClick={() => void send({cmd:"enqueue",list:results.list,index})}>+</button>
          </div>) : <p className="text-caption text-label-3">No songs found.</p>)}
        </div>
      </div>
      <div className="flex min-h-0 min-w-0 flex-col border-l border-separator pl-3">
        <h3 className="shrink-0 text-caption font-semibold text-label-2">Live lyrics</h3>
        {np ? <><LyricsPanel np={np} onSeek={seek} />{sample?.lyricLine && <p className="shrink-0 truncate text-center text-caption text-label-2" title={sample.lyricLine}>{sample.lyricLine}</p>}</> : <div className="flex flex-1 items-center justify-center text-caption text-label-3">Lyrics appear when a song plays.</div>}
      </div>
    </div>}
  </div>;
}
