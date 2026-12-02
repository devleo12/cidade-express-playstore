import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const root = process.cwd();
const res = path.join(root, 'android', 'app', 'src', 'main', 'res');
const icon = await readFile(path.join(root, 'public', 'favicon.svg'));
const foreground = await readFile(path.join(root, 'resources', 'icon-foreground.svg'));
const splash = await readFile(path.join(root, 'resources', 'splash.svg'));
const storeFeature = await readFile(path.join(root, 'resources', 'store-feature.svg'));

const densities = {
  mdpi: { icon: 48, foreground: 108 },
  hdpi: { icon: 72, foreground: 162 },
  xhdpi: { icon: 96, foreground: 216 },
  xxhdpi: { icon: 144, foreground: 324 },
  xxxhdpi: { icon: 192, foreground: 432 },
};

for (const [density, sizes] of Object.entries(densities)) {
  const dir = path.join(res, `mipmap-${density}`);
  const legacy = await sharp(icon, { density: 384 })
    .resize(sizes.icon, sizes.icon)
    .png({ compressionLevel: 9 })
    .toBuffer();
  await sharp(legacy).toFile(path.join(dir, 'ic_launcher.png'));
  await sharp(legacy).toFile(path.join(dir, 'ic_launcher_round.png'));

  const safeSize = Math.round(sizes.foreground * 0.66);
  const edge = sizes.foreground - safeSize;
  const before = Math.floor(edge / 2);
  const after = edge - before;
  await sharp(foreground, { density: 384 })
    .resize(safeSize, safeSize)
    .extend({ top: before, bottom: after, left: before, right: after, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toFile(path.join(dir, 'ic_launcher_foreground.png'));
}

const resourceDirs = await readdir(res, { withFileTypes: true });
for (const entry of resourceDirs) {
  if (!entry.isDirectory() || !entry.name.startsWith('drawable')) continue;
  const destination = path.join(res, entry.name, 'splash.png');
  try {
    const metadata = await sharp(destination).metadata();
    if (!metadata.width || !metadata.height) continue;
    await sharp(splash, { density: 192 })
      .resize(metadata.width, metadata.height, { fit: 'cover' })
      .png({ compressionLevel: 9 })
      .toFile(destination);
  } catch {
    // O diretório não possui splash rasterizado.
  }
}

await sharp(icon, { density: 384 })
  .resize(512, 512)
  .png({ compressionLevel: 9 })
  .toFile(path.join(root, 'play-store', 'icon-512.png'));

await sharp(storeFeature, { density: 192 })
  .resize(1024, 500)
  .png({ compressionLevel: 9 })
  .toFile(path.join(root, 'play-store', 'feature-graphic-1024x500.png'));
