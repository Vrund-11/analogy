import assert from "node:assert/strict";
import { test } from "node:test";
import { keepFit } from "./keepFit.ts";

test("keeps the previous layout object only when fields are unchanged", () => {
  const prev = { width: 80, visible: true };
  assert.equal(keepFit(prev, { width: 80, visible: true }), prev);
  const next = { width: 90, visible: true };
  assert.equal(keepFit(prev, next), next);
});
