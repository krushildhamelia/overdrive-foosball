/**
 * Lightweight zero-dependency local Wi-Fi LAN server for Overdrive Foosball.
 * Serves dist/ static files AND a minimal RFC 6455 WebSocket room relay at /ws.
 *
 * Usage:
 *   npm run build && npm run lan
 * Then open http://<your-lan-ip>:4173 on any two phones/iPads/laptops on the same Wi-Fi!
 */
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '../dist');
const PORT = Number(process.env.PORT || 4173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

const rooms = new Map(); // code -> { host: sock|null, guest: sock|null }

function sendWsText(socket, obj) {
  if (!socket || socket.destroyed) return;
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  let header;
  if (payload.length < 126) {
    header = Buffer.from([0x81, payload.length]);
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  socket.write(Buffer.concat([header, payload]));
}

function decodeFrames(buf) {
  const messages = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const b1 = buf[offset];
    const b2 = buf[offset + 1];
    const opcode = b1 & 0x0f;
    const masked = (b2 & 0x80) !== 0;
    let len = b2 & 0x7f;
    let headLen = 2;
    if (len === 126) {
      if (offset + 4 > buf.length) break;
      len = buf.readUInt16BE(offset + 2);
      headLen = 4;
    } else if (len === 127) {
      if (offset + 10 > buf.length) break;
      len = Number(buf.readBigUInt64BE(offset + 2));
      headLen = 10;
    }
    const maskLen = masked ? 4 : 0;
    if (offset + headLen + maskLen + len > buf.length) break;
    const maskStart = offset + headLen;
    const dataStart = maskStart + maskLen;
    const data = Buffer.from(buf.subarray(dataStart, dataStart + len));
    if (masked) {
      for (let i = 0; i < data.length; i++) data[i] ^= buf[maskStart + (i % 4)];
    }
    offset = dataStart + len;
    if (opcode === 0x08) messages.push({ close: true });
    else if (opcode === 0x01) messages.push({ text: data.toString('utf8') });
  }
  return { messages, rest: buf.subarray(offset) };
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  const safePath = path.normalize(urlPath === '/' ? '/index.html' : urlPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(DIST_DIR, safePath);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } else {
    const fallback = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(fallback)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(fallback).pipe(res);
    } else {
      res.writeHead(404);
      res.end('Run `npm run build` first.');
    }
  }
});

server.on('upgrade', (req, socket) => {
  const urlPath = (req.url || '').split('?')[0];
  if (urlPath !== '/ws') {
    socket.destroy();
    return;
  }
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64');

  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n',
    ].join('\r\n')
  );

  let buffer = Buffer.alloc(0);
  let roomCode = null;
  let role = null;

  const cleanup = () => {
    if (!roomCode) return;
    const room = rooms.get(roomCode);
    if (!room) return;
    if (role === 'host' && room.host === socket) room.host = null;
    if (role === 'guest' && room.guest === socket) room.guest = null;
    const other = role === 'host' ? room.guest : room.host;
    if (other) sendWsText(other, { type: 'peer_left' });
    if (!room.host && !room.guest) rooms.delete(roomCode);
    roomCode = null;
  };

  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    const { messages, rest } = decodeFrames(buffer);
    buffer = rest;
    for (const m of messages) {
      if (m.close) {
        cleanup();
        socket.end();
        return;
      }
      let msg;
      try { msg = JSON.parse(m.text); } catch { continue; }
      if (msg.type === 'join' && msg.room) {
        roomCode = String(msg.room).toUpperCase().slice(0, 8);
        role = msg.role === 'host' ? 'host' : 'guest';
        if (!rooms.has(roomCode)) rooms.set(roomCode, { host: null, guest: null });
        const room = rooms.get(roomCode);
        room[role] = socket;
        if (room.host && room.guest) {
          sendWsText(room.host, { type: 'room_ready', room: roomCode });
          sendWsText(room.guest, { type: 'room_ready', room: roomCode });
        } else {
          sendWsText(socket, { type: 'waiting', room: roomCode });
        }
        continue;
      }
      if (roomCode && rooms.has(roomCode)) {
        const room = rooms.get(roomCode);
        const peer = role === 'host' ? room.guest : room.host;
        if (peer) sendWsText(peer, { type: 'relay', payload: msg });
      }
    }
  });

  socket.on('close', cleanup);
  socket.on('error', cleanup);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\nOverdrive Foosball LAN Server running on port ${PORT}`);
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`  Wi-Fi URL: http://${net.address}:${PORT}`);
      }
    }
  }
  console.log(`  Local URL: http://localhost:${PORT}\n`);
});
