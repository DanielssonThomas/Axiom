import assert from "node:assert/strict";
import { test } from "node:test";
import { minimum } from "../src/index.mjs";

test("minimum is inclusive", () => {
  assert.deepEqual(minimum(2, 2), true);
});
