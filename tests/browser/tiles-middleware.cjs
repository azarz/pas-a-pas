/* Tuiles PNG déterministes pour le test WebGL navigateur, servies par webpack-dev-server. */
const zlib = require('node:zlib');

function chunk(type, data) {
  const name = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([name, data]);
  let crc = 0xffffffff;
  for (const byte of crcInput) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
  return Buffer.concat([length, name, data, crcBuffer]);
}

function makeTile(x, y, width = 256, height = 256) {
  const background = (x + y) % 2 === 0 ? [226, 232, 214] : [214, 224, 205];
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let py = 0; py < height; py++) {
    const row = py * stride;
    raw[row] = 0; // filtre PNG : None
    for (let px = 0; px < width; px++) {
      const border = px < 2 || py < 2;
      const color = border ? [150, 165, 140] : background;
      const offset = row + 1 + px * 3;
      raw[offset] = color[0]; raw[offset + 1] = color[1]; raw[offset + 2] = color[2];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 2; // 8 bits, truecolor RGB
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = function testTilesMiddleware(req, res, next) {
  const path = String(req.url || '').split('?')[0];
  if (!path.startsWith('/_tiles/')) return next();
  const parts = path.split('/');
  const x = Number(parts[3]);
  const y = Number(parts[4]?.replace(/\.png$/, ''));
  if (!Number.isInteger(x) || !Number.isInteger(y)) {
    res.statusCode = 400;
    res.end('Invalid tile coordinates');
    return;
  }
  const tile = makeTile(x, y);
  res.writeHead(200, {
    'Content-Type': 'image/png',
    'Content-Length': tile.length,
    'Cache-Control': 'public, max-age=60'
  });
  res.end(tile);
};
