/**
 * Collects the showcase's images and videos into `assets/showcase/`.
 *
 * Logos and banners come from each company's own site: the highest-resolution
 * touch icon for the logo, the Open Graph image for the banner. Quality varies
 * by site, so every file is meant to be looked at before it is uploaded.
 *
 * Videos come from Pixabay, whose Content License allows commercial use with
 * no attribution required. It needs a free key: sign in at pixabay.com, open
 * https://pixabay.com/api/docs/ and the key is shown on that page.
 *
 * Anything already in the folder is left alone, so a file you put there by
 * hand always wins over a fetched one.
 *
 * Usage:
 *   PIXABAY_API_KEY=... bun scripts/fetch-showcase-assets.ts
 *   bun scripts/fetch-showcase-assets.ts --images-only
 */
import { mkdir, writeFile, access, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  BRAND_COMPANIES,
  FILLER_COMPANIES,
  FILLER_CREATORS,
  HOST_COMPANY,
  HOST_CREATOR,
} from "../convex/models/showcase/world";

const ROOT = "assets/showcase";
const VIDEO_QUERY = "programmer laptop";
const VIDEO_COUNT = 8;
const MAX_BYTES = 40 * 1024 * 1024;
/** Fetched pages and images are untrusted input; nothing here is executed. */
const USER_AGENT = "tomoji-showcase-seed/1.0";

const imagesOnly = process.argv.includes("--images-only");

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function get(url: string, accept: string): Promise<Response | null> {
  try {
    const response = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept },
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
    });
    return response.ok ? response : null;
  } catch {
    return null;
  }
}

/** Resolves a possibly-relative asset URL against the page it was found on. */
function absolute(href: string, base: string): string | null {
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

/**
 * The best logo and banner a site advertises. Read with regexes rather than a
 * parser because this reads three tags from HTML that is often malformed, and
 * a wrong answer costs a manual replacement, not a bug.
 */
function readTags(html: string, base: string): { logo: string | null; banner: string | null } {
  const icons: { href: string; size: number }[] = [];
  for (const tag of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = /rel=["']([^"']+)["']/i.exec(tag[0])?.[1]?.toLowerCase() ?? "";
    if (!rel.includes("icon")) continue;
    const href = /href=["']([^"']+)["']/i.exec(tag[0])?.[1];
    if (href === undefined) continue;
    const sizes = /sizes=["'](\d+)x\d+["']/i.exec(tag[0])?.[1];
    const url = absolute(href, base);
    if (url === null) continue;
    // A declared size wins; failing that an apple-touch icon is the one most
    // sites publish at a usable resolution. `.ico` is ranked last because it
    // is usually 16x16, which is a smudge at avatar size.
    const declared = Number(sizes ?? (rel.includes("apple") ? 180 : 32));
    icons.push({ href: url, size: /\.ico(\?|$)/i.test(url) ? 1 : declared });
  }
  icons.sort((a, b) => b.size - a.size);
  const og = /<meta\b[^>]*property=["']og:image["'][^>]*>/i.exec(html)?.[0];
  const ogHref = og === undefined ? undefined : /content=["']([^"']+)["']/i.exec(og)?.[1];
  return {
    logo: icons[0]?.href ?? null,
    banner: ogHref === undefined ? null : absolute(ogHref, base),
  };
}

const EXTENSIONS = ["png", "jpg", "webp", "svg"] as const;

/**
 * The format a downloaded image really is, or null for one no browser can be
 * relied on to draw. Read from the bytes, never the content-type header: real
 * sites get that header wrong, and the uploader turns the extension into the
 * `contentType` S3 and the app then serve the file as. A JPEG saved as `.svg`
 * reaches the browser as XML and renders as nothing at all. `.ico` is among
 * the formats left out, because the one most sites serve is 16x16, and so is
 * JPEG XL, which neither Chrome nor Safari displays.
 */
function sniff(bytes: Uint8Array): (typeof EXTENSIONS)[number] | null {
  const starts = (...magic: number[]) => magic.every((byte, i) => bytes[i] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "png";
  if (starts(0xff, 0xd8, 0xff)) return "jpg";
  if (starts(0x52, 0x49, 0x46, 0x46) && starts(0, 0, 0, 0, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50)) {
    return "webp";
  }
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart();
  if (head.startsWith("<?xml") || head.startsWith("<svg") || head.startsWith("<!--")) return "svg";
  return null;
}

async function save(dir: string, name: string, url: string): Promise<string | null> {
  const response = await get(url, "image/*");
  if (response === null) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) return null;
  const extension = sniff(bytes);
  if (extension === null) return null;
  const path = join(dir, `${name}.${extension}`);
  if (await exists(path)) return path;
  await writeFile(path, bytes);
  // The same slot under another extension — a lettermark drawn on an earlier
  // run, or a file an earlier run saved under the wrong name — would otherwise
  // sit beside this one and be uploaded as a second copy of the slot.
  for (const other of EXTENSIONS) {
    if (other !== extension) await rm(join(dir, `${name}.${other}`), { force: true });
  }
  return path;
}

/**
 * A lettermark for a company that does not exist. The invented names in the
 * catalogue sometimes share a domain with a real business, and taking that
 * business's logo for a made-up company is worse than drawing one.
 */
function lettermark(name: string, wide: boolean): string {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  const [w, h] = wide ? [1200, 400] : [400, 400];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
  <rect width="${w}" height="${h}" fill="hsl(${hash} 42% 24%)"/>
  <text x="50%" y="50%" fill="hsl(${hash} 60% 88%)" font-family="Inter, system-ui, sans-serif"
    font-size="${wide ? 120 : 170}" font-weight="600" letter-spacing="8"
    text-anchor="middle" dominant-baseline="central">${initials}</text>
</svg>`;
}

/**
 * Whether a slot already holds a file, in whatever format it arrived in. The
 * uploader reads the slot from the name and ignores the extension, so a slot
 * is taken as soon as any one of them exists — and a file already in the
 * folder always wins over a fetched one.
 */
async function filled(dir: string, name: string): Promise<boolean> {
  const found = await Promise.all(
    [".png", ".jpg", ".jpeg", ".webp", ".svg"].map((ext) => exists(join(dir, `${name}${ext}`))),
  );
  return found.some(Boolean);
}

/** Draws the slots a company still has empty, so no screen shows a gap. */
async function drawMissing(dir: string, name: string, domain: string): Promise<string[]> {
  const drawn: string[] = [];
  for (const [suffix, wide] of [
    ["logo", false],
    ["banner", true],
  ] as const) {
    if (await filled(dir, `${domain}-${suffix}`)) continue;
    await writeFile(join(dir, `${domain}-${suffix}.svg`), lettermark(name, wide));
    drawn.push(suffix);
  }
  return drawn;
}

async function fetchCompanyImages(): Promise<void> {
  const dir = join(ROOT, "company");
  await mkdir(dir, { recursive: true });
  // Only companies that really exist are fetched from. An invented name can
  // share a domain with a real business, whose imagery is not ours to take.
  for (const company of [HOST_COMPANY, ...BRAND_COMPANIES]) {
    const base = `https://${company.domain}/`;
    const page = await get(base, "text/html");
    if (page === null) {
      const drawn = await drawMissing(dir, company.name, company.domain);
      console.error(
        `${company.domain}: site did not respond` +
          (drawn.length === 0 ? "" : `, drew ${drawn.join(" and ")}`),
      );
      continue;
    }
    const { logo, banner } = readTags(await page.text(), page.url);
    const saved: string[] = [];
    // Most sites serve this whether or not they advertise it in a link tag.
    for (const candidate of [logo, absolute("/apple-touch-icon.png", page.url)]) {
      if (candidate === null || saved.includes("logo")) continue;
      const path = await save(dir, `${company.domain}-logo`, candidate);
      if (path !== null) saved.push("logo");
    }
    if (banner !== null) {
      const path = await save(dir, `${company.domain}-banner`, banner);
      if (path !== null) saved.push("banner");
    }
    const drawn = await drawMissing(dir, company.name, company.domain);
    console.error(
      `${company.domain}: ${saved.length === 0 ? "nothing fetched" : saved.join(" and ")}` +
        (drawn.length === 0 ? "" : `, drew ${drawn.join(" and ")}`),
    );
  }
  for (const company of FILLER_COMPANIES) {
    await drawMissing(dir, company.name, company.domain);
  }
  console.error(`${FILLER_COMPANIES.length} invented companies: lettermarks only, by design`);
}

/**
 * A face for a creator who does not exist. Every persona in the catalogue is
 * invented, and the seed hangs invented earnings, posts and disputes on it, so
 * a photograph of a real person would be putting words in that person's mouth
 * — which is also the thing the Unsplash and Pexels licences carve out. These
 * are generated faces: photographic, and nobody's.
 *
 * The endpoint returns a different face per request and needs no key. It is
 * one request per creator, paced, because it is someone else's free service.
 */
const FACE_SOURCE = "https://thispersondoesnotexist.com/random-person.jpeg";
const FACE_PACING_MS = 1_200;

async function fetchCreatorFaces(): Promise<void> {
  const dir = join(ROOT, "creator");
  await mkdir(dir, { recursive: true });
  let saved = 0;
  let kept = 0;
  for (const creator of [HOST_CREATOR, ...FILLER_CREATORS]) {
    // Checked before the request rather than inside `save`: the demo creator's
    // photo is the user's own, and fetching first would spend a request to
    // find that out — or, if it came back in another format, overwrite it.
    if (await filled(dir, creator.handle)) {
      kept++;
      continue;
    }
    // A fresh query each time, so nothing in between serves the last face back.
    const path = await save(dir, creator.handle, `${FACE_SOURCE}?${creator.handle}`);
    if (path === null) {
      console.error(`${creator.handle}: no face returned`);
      continue;
    }
    saved++;
    await new Promise((resolve) => setTimeout(resolve, FACE_PACING_MS));
  }
  console.error(`${saved} creator faces fetched, ${kept} already in the folder and left alone`);
}

type PixabayVideo = { videos?: { medium?: { url?: string }; small?: { url?: string } } };

async function fetchVideos(key: string): Promise<void> {
  const dir = join(ROOT, "video");
  await mkdir(dir, { recursive: true });
  const search = new URL("https://pixabay.com/api/videos/");
  search.searchParams.set("key", key);
  search.searchParams.set("q", VIDEO_QUERY);
  search.searchParams.set("per_page", String(VIDEO_COUNT * 2));
  search.searchParams.set("safesearch", "true");
  const response = await get(search.toString(), "application/json");
  if (response === null) throw new Error("Pixabay did not respond. Check the key and try again.");
  const body = (await response.json()) as { hits?: PixabayVideo[] };
  const hits = body.hits ?? [];
  let saved = 0;
  for (const hit of hits) {
    if (saved === VIDEO_COUNT) break;
    const url = hit.videos?.medium?.url ?? hit.videos?.small?.url;
    if (url === undefined) continue;
    const path = join(dir, `clip-${saved + 1}.mp4`);
    if (await exists(path)) {
      saved++;
      continue;
    }
    const clip = await get(url, "video/*");
    if (clip === null) continue;
    const bytes = new Uint8Array(await clip.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) continue;
    await writeFile(path, bytes);
    console.error(`clip-${saved + 1}.mp4 (${Math.round(bytes.byteLength / 1024)} KB)`);
    saved++;
  }
  if (saved === 0) throw new Error("Pixabay returned no usable clips for the search.");
}

await mkdir(ROOT, { recursive: true });
await fetchCompanyImages();
await fetchCreatorFaces();
if (!imagesOnly) {
  const key = process.env.PIXABAY_API_KEY;
  if (key === undefined || key.trim() === "") {
    console.error(
      "\nPIXABAY_API_KEY is not set, so no videos were fetched.\n" +
        "Sign in at pixabay.com, open https://pixabay.com/api/docs/ and copy the key shown there,\n" +
        "or drop your own MP4s into assets/showcase/video/ and skip this step.",
    );
  } else {
    await fetchVideos(key.trim());
  }
}
console.error(`\nEverything is in ${ROOT}/. Look at each image before uploading it.`);
