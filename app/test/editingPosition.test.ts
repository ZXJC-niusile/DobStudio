import { test } from "node:test";
import assert from "node:assert/strict";
import { timecode } from "../src/editingPosition.ts";
import { ROUTES, routeLabel } from "../src/routes.ts";

test("timecode formats millisecond offsets consistently and clamps negative values", () => {
  assert.equal(timecode(0), "00:00:00.000");
  assert.equal(timecode(-500), "00:00:00.000");
  assert.equal(timecode(3500), "00:00:03.500");
  assert.equal(timecode(3723456), "01:02:03.456");
});

test("route registry defines unique ids and resolves every route label", () => {
  const ids = ROUTES.map((r) => r.id);
  assert.equal(new Set(ids).size, ROUTES.length);
  for (const r of ROUTES) {
    assert.equal(routeLabel(r.id), r.label);
    assert.ok(r.label.length > 0);
  }
});
