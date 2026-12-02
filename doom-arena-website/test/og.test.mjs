// Run with: npm test   (node's built-in runner, no extra deps)
//
// Guards the social link preview (Open Graph / X card): the meta tags in
// src/index.html and the image they point at. Crawlers (Facebook, X, WhatsApp,
// Discord, ...) do not run JS, so these must stay static in the HTML, use
// absolute https URLs, and the image must stay small enough for WhatsApp
// (which silently drops previews over ~300 KB).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const HTML = readFileSync(`${ROOT}src/index.html`, "utf8");
const IMAGE_PATH = `${ROOT}public/og-image.jpg`;

const SITE = "https://doom.cartesi.io/";
const IMAGE_URL = `${SITE}og-image.jpg`;
const WIDTH = 1200;
const HEIGHT = 630;
const MAX_BYTES = 300 * 1024;

// Collect every <meta property|name="..." content="..."> in the document.
function metaTags(html) {
  const tags = new Map();
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const key = tag.match(/\b(?:property|name)="([^"]+)"/i)?.[1];
    const content = tag.match(/\bcontent="([^"]*)"/i)?.[1];
    if (!key || content === undefined) continue;
    assert.ok(!tags.has(key), `duplicate meta tag ${key}`);
    tags.set(key, content);
  }
  return tags;
}

// Read width/height from a JPEG's start-of-frame segment.
export function jpegSize(buf) {
  assert.ok(buf[0] === 0xff && buf[1] === 0xd8, "not a JPEG (missing SOI marker)");
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) throw new Error(`bad JPEG marker at offset ${i}`);
    const marker = buf[i + 1];
    if (marker === 0xff) { i += 1; continue; } // fill byte
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2; // standalone markers, no length
      continue;
    }
    const len = buf.readUInt16BE(i + 2);
    // SOF0..SOF15, except DHT (C4), JPG (C8), DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS before any SOF
    i += 2 + len;
  }
  throw new Error("no SOF segment found in JPEG");
}

const META = metaTags(HTML);
const DESCRIPTION = META.get("description");

test("page has a description", () => {
  assert.ok(DESCRIPTION && DESCRIPTION.length >= 50, "description missing or too short");
});

test("canonical URL is the production site", () => {
  assert.match(HTML, /<link rel="canonical" href="https:\/\/doom\.cartesi\.io\/"\s*\/?>/);
});

test("Open Graph tags are present and absolute", () => {
  const expected = {
    "og:type": "website",
    "og:site_name": "Doom Arena",
    "og:title": "Doom Arena // Cartesi",
    "og:description": DESCRIPTION,
    "og:url": SITE,
    "og:image": IMAGE_URL,
    "og:image:secure_url": IMAGE_URL,
    "og:image:type": "image/jpeg",
    "og:image:width": String(WIDTH),
    "og:image:height": String(HEIGHT),
    "og:image:alt": "Doom Arena - powered by Cartesi",
  };
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(META.get(key), value, key);
  }
});

test("X (Twitter) card tags are present and match Open Graph", () => {
  assert.equal(META.get("twitter:card"), "summary_large_image");
  assert.equal(META.get("twitter:title"), META.get("og:title"));
  assert.equal(META.get("twitter:description"), META.get("og:description"));
  assert.equal(META.get("twitter:image"), META.get("og:image"));
  assert.equal(META.get("twitter:image:alt"), META.get("og:image:alt"));
});

test("every URL-valued social tag is absolute https", () => {
  for (const [key, value] of META) {
    if (/^(og|twitter):(url|image(:secure_url)?)$/.test(key)) {
      assert.match(value, /^https:\/\//, `${key} must be absolute https, got ${value}`);
    }
  }
});

test("og-image.jpg is a 1200x630 JPEG under 300 KB", () => {
  const { size } = statSync(IMAGE_PATH);
  assert.ok(size <= MAX_BYTES, `og-image.jpg is ${size} bytes, over ${MAX_BYTES} (WhatsApp limit)`);
  assert.deepEqual(jpegSize(readFileSync(IMAGE_PATH)), { width: WIDTH, height: HEIGHT });
});

test("jpegSize parser handles a minimal baseline header", () => {
  // SOI, APP0 (len 4: 2 bytes payload), SOF0 h=630 w=1200
  const buf = Buffer.from([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x76, 0x04, 0xb0, 0x03,
  ]);
  assert.deepEqual(jpegSize(buf), { width: 1200, height: 630 });
  assert.throws(() => jpegSize(Buffer.from([0x89, 0x50])), /not a JPEG/);
});
