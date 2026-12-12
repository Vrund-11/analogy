import assert from "node:assert/strict";
import { test } from "node:test";
import { shadeNowPlaying } from "./shadeModel.ts";
test("ShadeTube state maps milliseconds and playback modes to the lyrics model", () => {
  const np = shadeNowPlaying({track:{title:"Song",artist:"Artist"},playing:true,positionMs:12000,durationMs:240000,canSeek:true,shuffle:"smart",repeat:"one"}, "data:image/png;base64,AA", 100);
  assert.equal(np?.position,12); assert.equal(np?.duration,240); assert.equal(np?.updatedAt,100); assert.equal(np?.repeat,"track"); assert.equal(np?.shuffle,true); assert.equal(np?.canSeek,true);
});
test("missing track falls back and unknown duration cannot seek", () => {
  assert.equal(shadeNowPlaying({},null,0),null);
  const np=shadeNowPlaying({track:{title:"Live",artist:""},durationMs:0,canSeek:true},null,0);
  assert.equal(np?.canSeek,false);
});
