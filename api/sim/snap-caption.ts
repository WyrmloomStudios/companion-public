import sharp from 'sharp';

export async function snapCaption(
  image: Buffer,
  text: string,
): Promise<Buffer> {
  const { width = 1080, height = 1920 } = await sharp(image).metadata();
  const band = Math.round(height * 0.048);
  const top = Math.round(height * 0.62);

  const size = Math.min(
    Math.round(band * 0.56),
    Math.floor((width * 0.9) / Math.max(1, text.length * 0.55)),
  );
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <rect x="0" y="${top}" width="${width}" height="${band}" fill="black" fill-opacity="0.58"/>
  <text x="50%" y="${top + band / 2}" dominant-baseline="central" text-anchor="middle"
    font-family="Helvetica, Arial, 'Liberation Sans', sans-serif" font-weight="700"
    font-size="${size}" fill="white">${escaped}</text>
</svg>`;
  return sharp(image)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png()
    .toBuffer();
}
