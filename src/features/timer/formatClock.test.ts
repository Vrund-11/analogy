import assert from "node:assert/strict";
import { test } from "node:test";
import { formatClock } from "./formatClock.ts";

test("countdown formatting rounds up and handles invalid durations", () => {
  for (const [input, expected] of [[0, "0:00"], [0.2, "0:01"], [59.4, "1:00"], [125, "2:05"], [3725, "1:02:05"], [Infinity, "0:00"], [-3, "0:00"], [NaN, "0:00"]] as const) {
    assert.equal(formatClock(input), expected);
  }
});
