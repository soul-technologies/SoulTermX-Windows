'use strict';
/**
 * Wrap a PNG into an .ico container. Windows accepts PNG-compressed icon entries, so a 256x256 PNG
 * becomes a valid single-image icon without any image library.
 */

const fs = require('fs');

function pngToIco(pngPath, icoPath) {
  const png = fs.readFileSync(pngPath);
  if (png.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG: ' + pngPath);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);            // reserved
  header.writeUInt16LE(1, 2);            // type: icon
  header.writeUInt16LE(1, 4);            // one image
  const entry = Buffer.alloc(16);
  entry.writeUInt8(width >= 256 ? 0 : width, 0);
  entry.writeUInt8(height >= 256 ? 0 : height, 1);
  entry.writeUInt8(0, 2);                // palette
  entry.writeUInt8(0, 3);                // reserved
  entry.writeUInt16LE(1, 4);             // planes
  entry.writeUInt16LE(32, 6);            // bits per pixel
  entry.writeUInt32LE(png.length, 8);    // size
  entry.writeUInt32LE(6 + 16, 12);       // offset
  fs.writeFileSync(icoPath, Buffer.concat([header, entry, png]));
  return icoPath;
}

module.exports = { pngToIco };

if (require.main === module) {
  const [, , src, dst] = process.argv;
  if (!src || !dst) {
    console.error('usage: node png-to-ico.js <in.png> <out.ico>');
    process.exit(1);
  }
  pngToIco(src, dst);
  console.log('wrote ' + dst);
}
