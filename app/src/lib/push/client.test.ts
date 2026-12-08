import { test } from "node:test";
import assert from "node:assert/strict";
import { isIos, urlBase64ToUint8Array } from "./client.ts";

test("decodes a base64url VAPID key into its raw bytes", () => {

  assert.deepEqual([...urlBase64ToUint8Array("-__-")], [0xfb, 0xff, 0xfe]);

  assert.deepEqual([...urlBase64ToUint8Array("AQI")], [1, 2]);
});

test("a real VAPID public key decodes to an uncompressed P-256 point", () => {
  const key =
    "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
  const bytes = urlBase64ToUint8Array(key);
  assert.equal(bytes.length, 65);
  assert.equal(bytes[0], 0x04);
});

test("recognises iPhones, and iPads pretending to be Macs", () => {
  const iphone =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";
  const ipad =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15";
  const android = "Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/130.0";

  assert.equal(isIos(iphone, 5), true);
  assert.equal(isIos(ipad, 5), true);
  assert.equal(isIos(ipad, 0), false, "a real Mac has no touchscreen");
  assert.equal(isIos(android, 5), false);
});
