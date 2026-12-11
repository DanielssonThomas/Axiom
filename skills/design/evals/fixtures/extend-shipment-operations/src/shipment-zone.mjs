export function shipmentZone(country) {
  return country === "US" ? "domestic" : "international";
}
