import assert from "node:assert/strict";
import { test } from "node:test";
import { deliverySent } from "../src/index.mjs";

test("sent delivery identifies the item", () => {
  assert.deepEqual(deliverySent("D1"), "Sent: D1");
});
