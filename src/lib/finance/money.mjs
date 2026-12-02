const ZERO = BigInt(0),
  SCALE = BigInt(10000);
export function moneyUnits(value) {
  if (!/^-?\d+(?:\.\d{1,4})?$/.test(value))
    throw new Error("Invalid stored money.");
  const negative = value.startsWith("-"),
    [integer, fraction = ""] = (negative ? value.slice(1) : value).split(".");
  const units = BigInt(integer) * SCALE + BigInt(fraction.padEnd(4, "0"));
  return negative ? -units : units;
}
export function moneyText(value) {
  const digits = (value < ZERO ? -value : value).toString().padStart(5, "0");
  return `${value < ZERO ? "-" : ""}${digits.slice(0, -4)}.${digits.slice(-4)}`;
}
