/**
 * Host-authoritative Wi-Fi / LAN Multiplayer Manager.
 *
 * Supports three transports with the same message protocol:
 *  1. 'ws'        — Same Wi-Fi LAN WebSocket room relay (scripts/lan-server.mjs)
 *  2. 'webrtc'    — Serverless direct P2P WebRTC DataChannel (copy/paste short SDP codes; works on HTTPS/GitHub Pages)
 *  3. 'broadcast' — Instant same-device multi-tab testing via BroadcastChannel
 *
 * Families / child-safety: strictly anonymous room codes and preset safe emotes only (no free-text chat).
 */

function randomRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function encodeSignal(obj) {
  const json = JSON.stringify(obj);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeSignal(str) {
  const pad = str.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padded = pad + '='.repeat((4 - (pad.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(bytes));
}

export class WifiMultiplayer {
  constructor({ onStatus, onMessage, onPeerReady, onPeerClosed }) {
    this.onStatus = onStatus ?? (() => {});
    this.onMessage = onMessage ?? (() => {});
    this.onPeerReady = onPeerReady ?? (() => {});
    this.onPeerClosed = onPeerClosed ?? (() => {});

    this.transport = null; // 'ws' | 'webrtc' | 'broadcast'
    this.role = null; // 'host' | 'guest'
    this.roomCode = '';
    this.connected = false;
    this.latencyMs = 0;

    this.ws = null;
    this.bc = null;
    this.pc = null;
    this.dc = null;
  }

  setLatencyMs(ms) {
    this.latencyMs = Math.max(0, Math.min(400, Number(ms) || 0));
  }

  deliverIncoming(msg) {
    if (this.latencyMs > 0) {
      setTimeout(() => this.onMessage(msg), this.latencyMs);
    } else {
      this.onMessage(msg);
    }
  }

  disconnect() {
    this.connected = false;
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
    if (this.bc) {
      try { this.bc.close(); } catch {}
      this.bc = null;
    }
    if (this.dc) {
      try { this.dc.close(); } catch {}
      this.dc = null;
    }
    if (this.pc) {
      try { this.pc.close(); } catch {}
      this.pc = null;
    }
    this.transport = null;
    this.role = null;
  }

  send(payload) {
    if (!this.connected && this.transport !== 'broadcast') return;
    const raw = JSON.stringify(payload);
    const dispatch = () => {
      try {
        if (this.transport === 'ws' && this.ws?.readyState === WebSocket.OPEN) {
          this.ws.send(raw);
        } else if (this.transport === 'webrtc' && this.dc?.readyState === 'open') {
          this.dc.send(raw);
        } else if (this.transport === 'broadcast' && this.bc) {
          this.bc.postMessage({ from: this.role, payload });
        }
      } catch {
        // ignore transient send errors
      }
    };
    if (this.latencyMs > 0) setTimeout(dispatch, this.latencyMs);
    else dispatch();
  }

  // ---------- 1. Local Wi-Fi LAN WebSocket Relay (npm run lan) ----------

  defaultWsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  connectWs({ url, role, roomCode }) {
    this.disconnect();
    this.transport = 'ws';
    this.role = role;
    this.roomCode = (roomCode || randomRoomCode()).toUpperCase();
    const targetUrl = url || this.defaultWsUrl();
    this.onStatus(`Connecting to ${targetUrl}…`);

    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(targetUrl);
      this.ws = ws;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.disconnect();
          reject(new Error('LAN server timed out. Start `npm run lan` on your Wi-Fi host or use Direct P2P mode.'));
        }
      }, 4500);

      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ type: 'join', room: this.roomCode, role }));
        this.onStatus(role === 'host' ? `Room ${this.roomCode} created — waiting for Player 2…` : `Joining room ${this.roomCode}…`);
      });

      ws.addEventListener('message', (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.type === 'room_ready') {
          this.connected = true;
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            resolve({ roomCode: this.roomCode });
          }
          this.onStatus(`Connected on Wi-Fi (Room ${this.roomCode})`);
          this.onPeerReady({ role: this.role, roomCode: this.roomCode });
          return;
        }
        if (msg.type === 'waiting') {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            resolve({ roomCode: this.roomCode, waiting: true });
          }
          return;
        }
        if (msg.type === 'peer_left') {
          this.connected = false;
          this.onStatus('Opponent disconnected.');
          this.onPeerClosed();
          return;
        }
        if (msg.type === 'relay') {
          this.deliverIncoming(msg.payload);
        }
      });

      ws.addEventListener('error', () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          this.disconnect();
          reject(new Error('Could not reach LAN WebSocket server. Start `npm run lan` or use Direct P2P / Browser Tab mode.'));
        }
      });

      ws.addEventListener('close', () => {
        if (this.connected) {
          this.connected = false;
          this.onStatus('Connection closed.');
          this.onPeerClosed();
        }
      });
    });
  }

  // ---------- 2. Same-Browser Multi-Tab Test (Zero Server) ----------

  connectBroadcast({ role, roomCode }) {
    this.disconnect();
    this.transport = 'broadcast';
    this.role = role;
    this.roomCode = (roomCode || randomRoomCode()).toUpperCase();
    const bc = new BroadcastChannel(`overdrive-foosball-${this.roomCode}`);
    this.bc = bc;
    this.connected = true;

    bc.onmessage = (ev) => {
      const data = ev.data;
      if (!data || data.from === this.role) return;
      if (data.payload?.type === 'hello') {
        if (this.role === 'host') {
          this.bc.postMessage({ from: this.role, payload: { type: 'hello_ack' } });
          this.onStatus(`Tab Player 2 joined (Room ${this.roomCode})`);
          this.onPeerReady({ role: this.role, roomCode: this.roomCode });
        }
        return;
      }
      if (data.payload?.type === 'hello_ack') {
        this.onStatus(`Joined Tab Host (Room ${this.roomCode})`);
        this.onPeerReady({ role: this.role, roomCode: this.roomCode });
        return;
      }
      this.deliverIncoming(data.payload);
    };

    if (role === 'guest') {
      bc.postMessage({ from: this.role, payload: { type: 'hello' } });
      this.onStatus(`Looking for Tab Host in ${this.roomCode}…`);
    } else {
      this.onStatus(`Tab Host waiting — open another tab & join ${this.roomCode}`);
    }
    return { roomCode: this.roomCode };
  }

  // ---------- 3. Serverless Direct WebRTC (Works on GitHub Pages HTTPS) ----------

  waitForIceGather(pc) {
    return new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') {
        resolve();
        return;
      }
      const timeout = setTimeout(resolve, 2500);
      pc.addEventListener('icegatheringstatechange', () => {
        if (pc.iceGatheringState === 'complete') {
          clearTimeout(timeout);
          resolve();
        }
      });
    });
  }

  wireDataChannel(dc) {
    this.dc = dc;
    dc.onopen = () => {
      this.connected = true;
      this.onStatus('Direct Wi-Fi P2P Connected!');
      this.onPeerReady({ role: this.role, roomCode: 'P2P' });
    };
    dc.onmessage = (ev) => {
      try {
        this.deliverIncoming(JSON.parse(ev.data));
      } catch {
        // ignore bad packet
      }
    };
    dc.onclose = () => {
      this.connected = false;
      this.onStatus('P2P connection closed.');
      this.onPeerClosed();
    };
  }

  async createWebRTCHostCode() {
    this.disconnect();
    this.transport = 'webrtc';
    this.role = 'host';
    this.roomCode = 'P2P';
    const pc = new RTCPeerConnection({ iceServers: [] }); // Local Wi-Fi / LAN candidates only
    this.pc = pc;
    const dc = pc.createDataChannel('foosball', { ordered: false, maxRetransmits: 0 });
    this.wireDataChannel(dc);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this.waitForIceGather(pc);
    this.onStatus('Share this Host Code with Player 2, then paste their Reply Code.');
    return encodeSignal({ t: 'offer', sdp: pc.localDescription.sdp });
  }

  async acceptWebRTCOfferCreateAnswer(offerCode) {
    this.disconnect();
    this.transport = 'webrtc';
    this.role = 'guest';
    this.roomCode = 'P2P';
    const parsed = decodeSignal(offerCode);
    if (parsed.t !== 'offer') throw new Error('Invalid Host Code.');

    const pc = new RTCPeerConnection({ iceServers: [] });
    this.pc = pc;
    pc.ondatachannel = (ev) => this.wireDataChannel(ev.channel);

    await pc.setRemoteDescription({ type: 'offer', sdp: parsed.sdp });
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await this.waitForIceGather(pc);
    this.onStatus('Send this Reply Code back to the Host.');
    return encodeSignal({ t: 'answer', sdp: pc.localDescription.sdp });
  }

  async acceptWebRTCAnswer(answerCode) {
    if (!this.pc || this.role !== 'host') throw new Error('Start hosting first.');
    const parsed = decodeSignal(answerCode);
    if (parsed.t !== 'answer') throw new Error('Invalid Reply Code.');
    await this.pc.setRemoteDescription({ type: 'answer', sdp: parsed.sdp });
    this.onStatus('Completing direct Wi-Fi handshake…');
  }
}
