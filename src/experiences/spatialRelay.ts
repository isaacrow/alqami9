/**
 * Ultra-reliable zero-NAT-failure Phone <-> Desktop real-time spatial relay
 * using minimal MQTT 3.1.1 over standard TLS WebSocket (WSS).
 *
 * Bi-directional topics:
 *  - `alqami9/spatial/<roomId>`       (Phone -> Desktop: 30-50Hz 6-DOF slice plane + off-axis perspective)
 *  - `alqami9/spatial/<roomId>/host`  (Desktop -> Phone: active 3D model ID & shader style sync)
 */

export type RelayPalette = 'mri' | 'thermal' | 'xray';
export type RelayStyle = 'pbr' | 'mri' | 'xray';

export interface PhoneSpatialPacket {
  t: 'hello' | 'pose' | 'bye';
  /** 3D slice plane unit normal from phone physical orientation */
  nx: number;
  ny: number;
  nz: number;
  /** Physical push/pull slice depth (-0.85 .. +0.85) */
  depth: number;
  /** Off-axis viewer perspective shift (-1..1, -1..1, 0.65..1.5) */
  viewX: number;
  viewY: number;
  viewZ: number;
  /** Optional shell split 0..1 for 2-Hand Hologram */
  explode?: number;
  locked?: boolean;
  palette?: RelayPalette;
  /** Physical blade orientation: 'front' (phone screen pushes front-to-back) or 'top' (horizontal MRI slice) */
  bladeMode?: 'front' | 'top';
  /** Optional compact JPEG frame (disabled by default so monitor never mirrors phone cam!) */
  camFrame?: string;
}

export interface HostModelSyncPacket {
  t: 'model';
  modelId: string;
  style: RelayStyle;
}

const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];

const enc = new TextEncoder();
const dec = new TextDecoder();

function encodeVarInt(n: number): number[] {
  const out: number[] = [];
  let x = n;
  do {
    let b = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) b |= 128;
    out.push(b);
  } while (x > 0);
  return out;
}

function encodeUtf8(str: string): Uint8Array {
  const bytes = enc.encode(str);
  const out = new Uint8Array(2 + bytes.length);
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function buildConnect(clientId: string): Uint8Array {
  const vh = new Uint8Array([
    0x00, 0x04, 0x4d, 0x51, 0x54, 0x54,
    0x04, // MQTT 3.1.1
    0x02, // Clean Session
    0x00, 0x3c, // Keep Alive = 60s
  ]);
  const pl = encodeUtf8(clientId);
  const rem = encodeVarInt(vh.length + pl.length);
  return concatBytes([new Uint8Array([0x10, ...rem]), vh, pl]);
}

function buildSubscribe(packetId: number, topic: string): Uint8Array {
  const vh = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
  const t = encodeUtf8(topic);
  const qos = new Uint8Array([0x00]);
  const rem = encodeVarInt(vh.length + t.length + 1);
  return concatBytes([new Uint8Array([0x82, ...rem]), vh, t, qos]);
}

function buildPublish(topic: string, payload: string): Uint8Array {
  const t = encodeUtf8(topic);
  const pl = enc.encode(payload);
  const rem = encodeVarInt(t.length + pl.length);
  return concatBytes([new Uint8Array([0x30, ...rem]), t, pl]);
}

const PINGREQ = new Uint8Array([0xc0, 0x00]);

export class SpatialRelayClient {
  private ws: WebSocket | null = null;
  private pingTimer: number | null = null;
  private closed = false;
  private brokerIdx = 0;
  private rxBuf: Uint8Array = new Uint8Array(0);
  public connected = false;
  public brokerUrl = '';

  constructor(
    public readonly roomId: string,
    private readonly role: 'host' | 'phone',
    private readonly callbacks: {
      onReady?: (broker: string, brokerIdx: number) => void;
      onMessage?: (pkt: PhoneSpatialPacket) => void;
      onHostSync?: (pkt: HostModelSyncPacket) => void;
      onDisconnect?: () => void;
    },
    private readonly startBrokerIdx = 0
  ) {}

  private get phoneTopic() {
    return `alqami9/spatial/${this.roomId}`;
  }

  private get hostTopic() {
    return `alqami9/spatial/${this.roomId}/host`;
  }

  start() {
    this.closed = false;
    this.tryBroker(this.startBrokerIdx);
  }

  private tryBroker(idx: number) {
    if (this.closed) return;
    this.brokerIdx = idx % BROKERS.length;
    const url = BROKERS[this.brokerIdx];
    this.brokerUrl = url;

    let opened = false;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url, ['mqtt']);
    } catch {
      window.setTimeout(() => this.tryBroker(idx + 1), 600);
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    const connectTimeout = window.setTimeout(() => {
      if (!opened && !this.closed) {
        try { ws.close(); } catch { /* ignore */ }
        this.tryBroker(idx + 1);
      }
    }, 3800);

    ws.onopen = () => {
      const cid = `alq9_${this.role}_${Math.random().toString(36).slice(2, 9)}`;
      ws.send(buildConnect(cid));
    };

    ws.onmessage = (ev) => {
      if (!(ev.data instanceof ArrayBuffer)) return;
      const chunk = new Uint8Array(ev.data);
      const merged = new Uint8Array(this.rxBuf.length + chunk.length);
      merged.set(this.rxBuf, 0);
      merged.set(chunk, this.rxBuf.length);
      this.rxBuf = merged;

      while (this.rxBuf.length >= 2) {
        const header = this.rxBuf[0];
        const type = header >> 4;
        let mult = 1;
        let remLen = 0;
        let pos = 1;
        let complete = false;
        while (pos < this.rxBuf.length) {
          const b = this.rxBuf[pos++];
          remLen += (b & 127) * mult;
          if ((b & 128) === 0) {
            complete = true;
            break;
          }
          mult *= 128;
          if (pos > 5) break;
        }
        if (!complete || this.rxBuf.length < pos + remLen) break;

        const body = this.rxBuf.subarray(pos, pos + remLen);
        this.rxBuf = this.rxBuf.subarray(pos + remLen);

        if (type === 2) {
          opened = true;
          window.clearTimeout(connectTimeout);
          this.connected = true;
          if (this.role === 'host') {
            ws.send(buildSubscribe(1, this.phoneTopic));
          } else {
            // Phone subscribes to Desktop model/style updates!
            ws.send(buildSubscribe(2, this.hostTopic));
          }
          if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
          this.pingTimer = window.setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) ws.send(PINGREQ);
          }, 25000);
          this.callbacks.onReady?.(url, this.brokerIdx);
        } else if (type === 3) {
          if (body.length < 2) continue;
          const tLen = (body[0] << 8) | body[1];
          const topicStr = dec.decode(body.subarray(2, 2 + tLen));
          const qos = (header >> 1) & 0x03;
          const pStart = 2 + tLen + (qos > 0 ? 2 : 0);
          if (pStart > body.length) continue;
          try {
            const parsed = JSON.parse(dec.decode(body.subarray(pStart)));
            if (topicStr.endsWith('/host')) {
              this.callbacks.onHostSync?.(parsed as HostModelSyncPacket);
            } else {
              this.callbacks.onMessage?.(parsed as PhoneSpatialPacket);
            }
          } catch {
            /* ignore malformed */
          }
        }
      }
    };

    ws.onerror = () => {
      /* onclose handles fallback */
    };

    ws.onclose = () => {
      window.clearTimeout(connectTimeout);
      if (this.pingTimer !== null) {
        window.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      const wasConnected = this.connected;
      this.connected = false;
      if (wasConnected) this.callbacks.onDisconnect?.();
      if (!this.closed) {
        window.setTimeout(() => this.tryBroker(this.brokerIdx + 1), opened ? 1200 : 400);
      }
    };
  }

  publish(pkt: PhoneSpatialPacket) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.connected) return;
    // Backpressure guard: drop intermediate pose ticks if socket buffer is backed up (prevents lag buildup!)
    if (pkt.t === 'pose' && this.ws.bufferedAmount > 512) return;
    try {
      this.ws.send(buildPublish(this.phoneTopic, JSON.stringify(pkt)));
    } catch {
      /* ignore transient socket error */
    }
  }

  publishHostSync(pkt: HostModelSyncPacket) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.connected) return;
    try {
      this.ws.send(buildPublish(this.hostTopic, JSON.stringify(pkt)));
    } catch {
      /* ignore transient socket error */
    }
  }

  stop() {
    this.closed = true;
    this.connected = false;
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.ws = null;
  }
}

export interface SharedPhoneState {
  connected: boolean;
  roomId: string | null;
  lastPacket: PhoneSpatialPacket | null;
  lastCamFrame: string | null;
  lastUpdated: number;
  activeModelId: string;
  activeStyle: RelayStyle;
}

export const sharedPhoneState: SharedPhoneState = {
  connected: false,
  roomId: null,
  lastPacket: null,
  lastCamFrame: null,
  lastUpdated: 0,
  activeModelId: 'KFL-KSH-2165',
  activeStyle: 'pbr',
};

let activeHostRelay: SpatialRelayClient | null = null;
let activeBrokerIdx = 0;
let staleTimer: number | null = null;

type SpatialPhoneListener = (connected: boolean, pkt: PhoneSpatialPacket | null) => void;
const phoneListeners = new Set<SpatialPhoneListener>();

/** Zero-allocation direct subscription for 60Hz phone spatial poses (skips DOM CustomEvent overhead). */
export function subscribeSpatialPhone(cb: SpatialPhoneListener): () => void {
  phoneListeners.add(cb);
  return () => {
    phoneListeners.delete(cb);
  };
}

function notifyPhoneListeners(connected: boolean, pkt: PhoneSpatialPacket | null) {
  for (const cb of phoneListeners) {
    try {
      cb(connected, pkt);
    } catch {
      /* ignore listener errors */
    }
  }
  window.dispatchEvent(new CustomEvent('alqami:spatial-phone', { detail: { connected, pkt } }));
}

function buildPairUrl(roomId: string, brokerIdx: number): string {
  const u = new URL(window.location.href);
  u.searchParams.set('wand', roomId);
  u.searchParams.set('b', String(brokerIdx));
  u.searchParams.set('model', sharedPhoneState.activeModelId);
  u.searchParams.set('style', sharedPhoneState.activeStyle);
  return u.toString();
}

/** Called by Desktop tabs whenever the active 3D model or shader changes so Phone renders the EXACT same 3D model! */
export function publishDesktopModelState(modelId: string, style: RelayStyle = 'pbr') {
  sharedPhoneState.activeModelId = modelId;
  sharedPhoneState.activeStyle = style;
  activeHostRelay?.publishHostSync({ t: 'model', modelId, style });
}

export function startDesktopSpatialHost(
  onStatus: (s: { state: 'connecting' | 'waiting' | 'connected'; roomId: string; url: string }) => void
): string {
  const roomId = sharedPhoneState.roomId || `alq9-${Math.random().toString(36).slice(2, 8)}`;
  sharedPhoneState.roomId = roomId;

  if (activeHostRelay && activeHostRelay.connected) {
    onStatus({
      state: sharedPhoneState.connected ? 'connected' : 'waiting',
      roomId,
      url: buildPairUrl(roomId, activeBrokerIdx),
    });
    return roomId;
  }

  onStatus({ state: 'connecting', roomId, url: buildPairUrl(roomId, activeBrokerIdx) });

  activeHostRelay?.stop();
  activeHostRelay = new SpatialRelayClient(roomId, 'host', {
    onReady: (_broker, idx) => {
      activeBrokerIdx = idx;
      onStatus({
        state: sharedPhoneState.connected ? 'connected' : 'waiting',
        roomId,
        url: buildPairUrl(roomId, idx),
      });
    },
    onMessage: (pkt) => {
      const url = buildPairUrl(roomId, activeBrokerIdx);
      if (pkt.t === 'bye') {
        sharedPhoneState.connected = false;
        notifyPhoneListeners(false, null);
        onStatus({ state: 'waiting', roomId, url });
        return;
      }
      const wasConnected = sharedPhoneState.connected;
      sharedPhoneState.connected = true;
      sharedPhoneState.lastPacket = pkt;
      if (pkt.camFrame) sharedPhoneState.lastCamFrame = pkt.camFrame;
      sharedPhoneState.lastUpdated = performance.now();

      if (!wasConnected || pkt.t === 'hello') {
        // Immediately sync current desktop 3D model & style to the newly connected phone!
        activeHostRelay?.publishHostSync({
          t: 'model',
          modelId: sharedPhoneState.activeModelId,
          style: sharedPhoneState.activeStyle,
        });
        if (!wasConnected) onStatus({ state: 'connected', roomId, url });
      }
      notifyPhoneListeners(true, pkt);

      if (staleTimer !== null) window.clearTimeout(staleTimer);
      staleTimer = window.setTimeout(() => {
        if (performance.now() - sharedPhoneState.lastUpdated > 12000) {
          sharedPhoneState.connected = false;
          notifyPhoneListeners(false, null);
          onStatus({ state: 'waiting', roomId, url });
        }
      }, 13000);
    },
  });
  activeHostRelay.start();
  return roomId;
}

export function stopDesktopSpatialHost() {
  activeHostRelay?.stop();
  activeHostRelay = null;
  sharedPhoneState.connected = false;
  sharedPhoneState.roomId = null;
  sharedPhoneState.lastPacket = null;
  sharedPhoneState.lastCamFrame = null;
  notifyPhoneListeners(false, null);
}
