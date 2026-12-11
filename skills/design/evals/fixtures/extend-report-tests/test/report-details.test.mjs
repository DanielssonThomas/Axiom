import assert from "node:assert/strict";
import { test } from "node:test";
import { details } from "../src/index.mjs";

test("details includes the label", () => {
  assert.deepEqual(details({label: "a"}), "a");
});
