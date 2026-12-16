/**
 * Puts everything in `assets/showcase/` into the deployment's media bucket and
 * hangs it on the seeded world.
 *
 * The browser upload path grants a staging key and promotes it after
 * inspection. There is no browser here and no session to grant one to, so each
 * file goes straight to its permanent key and the row is written complete.
 *
 * Refuses to run unless the deployment has opted into the showcase seed, and
 * writes nothing outside `media/<kind>/`.
 *
 * Expected layout, which `fetch-showcase-assets.ts` produces:
 *   assets/showcase/company/<domain>-logo.<ext>
 *   assets/showcase/company/<domain>-banner.<ext>
 *   assets/showcase/creator/<handle>.<ext>
 *   assets/showcase/video/*.mp4
 *
 * Usage: bun scripts/upload-showcase-media.ts [--prod]
 */
import { readFile, readdir } from "node:fs/promises";
import { extname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const ROOT = "assets/showcase";
const MAX_BYTES = 250 * 1024 * 1024;
const prod = process.argv.includes("--prod");
const deployment = prod ? ["--prod"] : [];

const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

type Upload = {
  kind: string;
  permanentKey: string;
  contentType: string;
  sizeBytes: number;
  slot: string;
};

function convexEnv(name: string): string {
  const result = spawnSync("bunx", ["convex", "env", "get", ...deployment, "--", name], {
    encoding: "utf8",
  });
  const value = result.stdout?.trim();
  if (result.status !== 0 || !value) {
    throw new Error(`Could not read ${name} from the deployment.`);
  }
  return value;
}

if (convexEnv("TOMOJI_SHOWCASE_SEED") !== "true") {
  console.error(
    "TOMOJI_SHOWCASE_SEED is not true on this deployment. Refusing to upload showcase media.",
  );
  process.exit(1);
}

const client = new S3Client({ region: convexEnv("S3_MEDIA_REGION") });
const bucket = convexEnv("S3_MEDIA_BUCKET");

async function list(dir: string): Promise<string[]> {
  try {
    return await readdir(join(ROOT, dir));
  } catch {
    return [];
  }
}

async function put(kind: string, slot: string, path: string, contentType: string): Promise<Upload> {
  const body = await readFile(path);
  if (body.byteLength < 1 || body.byteLength > MAX_BYTES) {
    throw new Error(`${path} is ${body.byteLength} bytes, outside the allowed range.`);
  }
  const permanentKey = `media/${kind}/${crypto.randomUUID()}`;
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: permanentKey,
      Body: body,
      ContentType: contentType,
    }),
  );
  console.error(`${path} -> ${permanentKey}`);
  return { kind, permanentKey, contentType, sizeBytes: body.byteLength, slot };
}

const uploads: Upload[] = [];

for (const name of await list("company")) {
  const type = IMAGE_TYPES[extname(name).toLowerCase()];
  if (type === undefined) continue;
  const base = name.slice(0, -extname(name).length);
  const banner = base.endsWith("-banner");
  const logo = base.endsWith("-logo");
  if (!banner && !logo) continue;
  uploads.push(
    await put(
      banner ? "company-banner" : "company-profile-picture",
      base.slice(0, banner ? -7 : -5),
      join(ROOT, "company", name),
      type,
    ),
  );
}

for (const name of await list("creator")) {
  const type = IMAGE_TYPES[extname(name).toLowerCase()];
  if (type === undefined) continue;
  uploads.push(
    await put(
      "profile-picture",
      name.slice(0, -extname(name).length),
      join(ROOT, "creator", name),
      type,
    ),
  );
}

for (const name of await list("video")) {
  if (extname(name).toLowerCase() !== ".mp4") continue;
  uploads.push(await put("video-submission", "video", join(ROOT, "video", name), "video/mp4"));
}

if (uploads.length === 0) {
  console.error(`Nothing to upload. Run fetch-showcase-assets.ts, or put files in ${ROOT}/.`);
  process.exit(1);
}

const attach = spawnSync(
  "bunx",
  ["convex", "run", ...deployment, "seedShowcase:attachMedia", JSON.stringify({ files: uploads })],
  { encoding: "utf8", stdio: ["ignore", "inherit", "inherit"] },
);
process.exit(attach.status ?? 1);
