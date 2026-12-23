const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const pngToIcoModule = require('png-to-ico');

const pngToIco = pngToIcoModule.default || pngToIcoModule;
const assetsDir = path.join(__dirname, '..', 'assets');
const svgPath = path.join(assetsDir, 'icon.svg');
const svg = fs.readFileSync(svgPath);

async function main() {
  const png512 = path.join(assetsDir, 'icon.png');
  await sharp(svg).resize(512, 512).png().toFile(png512);

  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const buffers = [];
  for (const size of sizes) {
    buffers.push(await sharp(svg).resize(size, size).png().toBuffer());
  }
  const ico = await pngToIco(buffers);
  fs.writeFileSync(path.join(assetsDir, 'icon.ico'), ico);
  console.log('icon.png and icon.ico generated');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
