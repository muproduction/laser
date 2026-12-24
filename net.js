// 두 휴대폰 사이에 짧은 신호(맞음, 체력, 시작)만 주고받는다. 무료 중계 서버 두 곳을 함께 써서 한 곳이 끊겨도 이어진다.
// 내용은 방 번호로 잠근 뒤 보낸다. 카메라 화면은 보내지 않는다.
const SERVERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const enc = new TextEncoder(), dec = new TextDecoder();
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const str = s => { const b = enc.encode(s); return cat([b.length >> 8, b.length & 255], b); };
const size = n => { const o = []; do { let b = n % 128; n = n >> 7; if (n) b |= 128; o.push(b); } while (n); return o; };
const pack = (h, body) => cat([h], size(body.length), body);
const rnd = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');
const sha = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));

// 밖에서 온 값은 그대로 믿지 않는다. 방 번호를 아는 사람이 엉뚱한 값을 보내도 게임이 망가지지 않게, 아는 신호이고 값의 모양이 맞을 때만 넘긴다
const none = v => v === undefined, int = (v, a, b) => Number.isInteger(v) && v >= a && v <= b, id = v => typeof v === 'string' && /^[0-9a-f]{12}$/.test(v), text = (v, n) => typeof v === 'string' && v.length <= n;
const side = v => v === 'blue' || v === 'orange', turn = m => int(m.r, 0, 9999), score = w => !!w && int(w.blue, 0, 3) && int(w.orange, 0, 3);
const crew = p => Array.isArray(p) && p.length <= 10 && p.every(x => x && id(x.id) && text(x.n, 12) && side(x.t));
const nums = a => Array.isArray(a) && a.length === 19 && a.every(Number.isFinite), wear = s => nums(s.top) && (s.leg == null || nums(s.leg)), look = s => !!s && wear(s) && (s.rough == null || wear(s.rough));
const FINE = new Map(Object.entries({
  join: m => none(m.n) || text(m.n, 40), welcome: () => true, full: () => true, bye: () => true, back: () => true, shot: () => true,
  no: m => text(m.why, 80), list: m => crew(m.p), dir: m => Number.isFinite(m.h), cloth: m => id(m.who) && !!m.v && look(m.v.f) && look(m.v.b),
  st: m => turn(m) && (none(m.hp) || int(m.hp, 0, 4)) && (none(m.has) || Array.isArray(m.has) && m.has.length <= 40 && m.has.every(id)),
  start: m => turn(m) && int(m.sec, 1, 15) && int(m.goal, 1, 3) && score(m.wins) && (none(m.players) || crew(m.players)),
  hit: m => turn(m) && int(m.d, 1, 2), hp: m => turn(m) && int(m.hp, 0, 4) && (none(m.who) || id(m.who)), end: m => turn(m) && (m.w === null || side(m.w)) && score(m.wins)
}));

class Relay {
  constructor(url, topic, got, changed) { Object.assign(this, {url, topic, got, changed, up: false, wait: 800}); this.open(); }
  open() {
    if (this.dead) return;
    let ws; try { ws = this.ws = new WebSocket(this.url, 'mqtt'); } catch { return this.again(); }
    ws.binaryType = 'arraybuffer';
    this.guard = setTimeout(() => ws.close(), 12000);
    ws.onopen = () => ws.send(pack(0x10, cat(str('MQTT'), [4, 2, 0, 40], str('mj' + rnd()))));
    ws.onmessage = e => { this.seen = Date.now(); this.read(new Uint8Array(e.data)); };
    ws.onclose = () => { if (this.ws !== ws) return; clearTimeout(this.guard); clearInterval(this.beat); this.set(false); this.again(); };
  }
  again() { if (!this.dead) { clearTimeout(this.retry); this.retry = setTimeout(() => this.open(), this.wait); this.wait = Math.min(8000, this.wait * 1.7); } }
  set(v) { if (this.up !== v) { this.up = v; this.changed(); } }
  read(b) {
    let i = 0;
    while (i < b.length) {
      const kind = b[i++] >> 4; let n = 0, m = 1, x;
      do { x = b[i++]; n += (x & 127) * m; m *= 128; } while (x & 128);
      const p = b.subarray(i, i + n); i += n;
      if (kind === 2 && p[1] === 0) this.ws.send(pack(0x82, cat([0, 1], str(this.topic), [0])));
      else if (kind === 9) {
        clearTimeout(this.guard); this.wait = 800; this.set(true); const ws = this.ws;
        clearInterval(this.beat);
        this.beat = setInterval(() => { if (Date.now() - this.seen > 45000) ws.close(); else if (ws.readyState === 1) ws.send(new Uint8Array([0xC0, 0])); }, 15000);
      } else if (kind === 3) this.got(p.slice(2 + (p[0] << 8 | p[1])));
    }
  }
  send(data) { if (this.up && this.ws.readyState === 1) this.ws.send(pack(0x30, cat(str(this.topic), data))); }
  close() { this.dead = true; clearTimeout(this.retry); clearTimeout(this.guard); clearInterval(this.beat); this.ws?.close(); }
}

export class Room {
  constructor(code, onmsg, onstate) { this.me = rnd(); this.onmsg = onmsg; this.onstate = onstate; this.seen = new Set(); this.waiting = new Map(); this.relays = []; this.ready = this.open(code); }
  async open(code) {
    const t = await sha('majussogi-room-' + code), k = await sha('majussogi-key-' + code);
    this.key = await crypto.subtle.importKey('raw', k, 'AES-GCM', false, ['encrypt', 'decrypt']);
    if (this.dead) return;
    const topic = 'mjsg/' + Array.from(t.slice(0, 12), b => b.toString(16).padStart(2, '0')).join('');
    this.relays = SERVERS.map(u => new Relay(u, topic, d => this.got(d), () => this.onstate(this.up)));
    this.timer = setInterval(() => { for (const [i, w] of this.waiting) { if (++w.n > 14) this.waiting.delete(i); else this.put(w.m); } }, 600);
  }
  get up() { return this.relays.some(r => r.up); }
  async got(d) {
    let m; try { m = JSON.parse(dec.decode(await crypto.subtle.decrypt({name: 'AES-GCM', iv: d.slice(0, 12)}, this.key, d.slice(12)))); } catch { return; }
    if (!m || !id(m.f) || !text(m.i, 20)) return;
    if (m.f === this.me || (m.to && m.to !== this.me)) return;
    if (m.t === 'ack') { this.waiting.delete(m.a); return; }
    if (!FINE.get(m.t)?.(m)) return;
    if (m.sure) this.put({i: rnd(), f: this.me, to: m.f, t: 'ack', a: m.i});
    if (this.seen.has(m.i)) return;                 // 두 서버로 같은 신호가 오면 한 번만 쓴다
    this.seen.add(m.i); if (this.seen.size > 600) this.seen.delete(this.seen.values().next().value);
    this.onmsg(m);
  }
  async put(m) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const c = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv}, this.key, enc.encode(JSON.stringify(m))));
    const d = cat(iv, c); for (const r of this.relays) r.send(d);
  }
  send(t, o = {}) { this.put({...o, t, i: rnd(), f: this.me}); }
  sure(t, o = {}) { const m = {...o, t, i: rnd(), f: this.me, sure: 1}; this.waiting.set(m.i, {m, n: 0}); this.put(m); }  // 받았다는 답이 올 때까지 다시 보낸다
  close() { this.dead = true; clearInterval(this.timer); setTimeout(() => this.relays.forEach(r => r.close()), 400); }
}
