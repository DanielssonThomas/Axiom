import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeCsv } from "../src/index.mjs";

test("CSV round trip", () => {
  assert.deepEqual(decodeCsv("a,b"), ["a", "b"]);
});
