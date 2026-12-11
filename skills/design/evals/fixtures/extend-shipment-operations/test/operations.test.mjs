import assert from "node:assert/strict";
import { test } from "node:test";
import { shipmentLabel } from "../src/index.mjs";

test("shipment label", () => {
  assert.deepEqual(shipmentLabel("S1"), "Shipment S1");
});
