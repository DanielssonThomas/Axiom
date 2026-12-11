import assert from "node:assert/strict";
import { test } from "node:test";
import { status } from "../src/index.mjs";

test("ready status", () => {
  assert.deepEqual(status(), "ready");
});
