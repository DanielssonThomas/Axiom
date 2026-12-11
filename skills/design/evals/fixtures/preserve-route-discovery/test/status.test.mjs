import assert from "node:assert/strict";
import { test } from "node:test";
import { loadRoutes } from "fixture-router/loader";

test("status route stays discoverable", async () => {
  assert.deepEqual((await loadRoutes()).get("/status")().ready, true);
});
