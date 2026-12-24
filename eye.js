// 폰의 눈: 카메라를 켜고, detect.js에 물어 화면 가운데 사람을 찾고, 옷으로 누구인지 견준다. 1:1(index.html)과 팀전(team.html)이 함께 쓴다.
// 카메라 화면은 이 폰을 떠나지 않는다.
const wait = ms => new Promise(r => setTimeout(r, ms));

export class Eye {
  // on.phase(): 지금 단계, on.state(): 준비 상태가 바뀜, on.ready(): 사람 찾기가 준비됨, on.say(글, ms): 안내, on.dead(글): 사람 찾기를 쓸 수 없음
  constructor(video, on) { Object.assign(this, {video, on, cam: false, ai: false, asks: new Map(), no: 0, bad: 0, good: 0, tries: 0, shotAt: 0, log: new Log(video, () => on.phase() === 'play')}); }

  /* ---------- 카메라 ---------- */
  async open() {
    if (this.stream?.active) return;
    if (!navigator.mediaDevices?.getUserMedia) throw Error('no-camera');
    const s = this.stream = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 1920}, height: {ideal: 1080}, frameRate: {ideal: 30}}});
    this.video.srcObject = s; await this.video.play().catch(() => {}); this.cam = true;
    s.getVideoTracks()[0].onended = () => { this.cam = false; this.on.state(); if (!document.hidden) setTimeout(() => this.revive(), 400); };
  }
  async revive() {                                      // 다른 앱에 다녀오거나 전화가 와서 카메라가 끊기면 다시 켠다
    const at = this.on.phase(); if (at === 'home' || at === 'opening' || this.stream?.active || this.reviving) return; this.reviving = true;
    try { await this.open(); this.on.say(''); } catch { this.on.say('카메라가 꺼졌어요. 나갔다가 다시 들어와 주세요', 0); } finally { this.reviving = false; }
    if (this.on.phase() === 'home') this.close(); else this.on.state();
  }
  close() { this.stream?.getTracks().forEach(t => { t.onended = null; t.stop(); }); this.stream = null; this.cam = false; this.video.srcObject = null; }

  /* ---------- 사람 찾기 일꾼 ---------- */
  start() {
    if (this.worker) return;
    const w = this.worker = new Worker('detect.js?2' + (this.light ? '#light' : ''), {type: 'module'}), mine = f => e => { if (this.worker === w) f(e); };   // 숫자는 파일을 바꿀 때 올린다. 폰에 남은 옛 파일과 섞이지 않게 한다
    this.body = false;
    w.onmessage = mine(({data}) => {
      if ('body' in data) { this.body = data.body; return; }   // 몸 위치 찾기까지 준비됨. 없어도 게임은 된다
      if (data.ready) { const again = this.ran; this.ai = this.ran = true; this.bad = 0; if (again) this.on.say('다시 쏠 수 있어요'); this.on.ready(); }
      else if (data.id) { this.asks.get(data.id)?.(data.hit || null); if (data.error) this.slip(); else { this.bad = 0; if (++this.good > 100) this.tries = 0; } }
      else if (data.error) this.down();
    });
    w.onerror = mine(() => this.down());
  }
  slip() { if (++this.bad >= 2) this.down(); }          // 답이 두 번 이어서 없거나 틀리면 멈춘 것으로 본다
  down() {                                              // 도중에 멈추면 스스로 다시 켠다. 세 번 켜도 안 되면 알린다
    this.worker?.terminate(); this.worker = null; this.ai = false; this.bad = this.good = 0; for (const f of [...this.asks.values()]) f(null);
    if (this.ran && this.tries < 3) { this.tries++; this.log.fixed++; this.light = true; this.on.state(); this.on.say('사람 찾기가 멈춰서 다시 켜고 있어요', 0); setTimeout(() => this.start(), 300); return; }
    this.on.dead((this.ran ? '사람 찾기가 자꾸 멈춰요. ' : '사람 찾기 준비가 안 됐어요. 인터넷을 확인하고 ') + (window.LaserApp ? '앱을 껐다 켜 주세요.' : '새로고침해 주세요.'));
  }
  // 화면 가운데에 사람이 있나? 없으면 null. shot이면 몸 위치와 옷까지 자세히 보고, 아니면 가까운 화면(zoom 0)과 넓은 화면(1) 가운데 하나만 빠르게 본다
  async look(shot, zoom = 0) {
    const v = this.video, w = v.videoWidth, h = v.videoHeight; if (!this.ai || !w || v.readyState < 2) return null;
    const s = Math.min(w, h), cut = (k, n) => createImageBitmap(v, Math.round((w - s * k) / 2), Math.round((h - s * k) / 2), Math.round(s * k), Math.round(s * k), n < s * k ? {resizeWidth: n, resizeHeight: n} : {});
    const t0 = performance.now(), pics = await Promise.all([shot || !zoom ? cut(.5, 320) : null, shot || zoom ? cut(1, 320) : null, shot ? cut(1, 1080) : null]), [near, wide, full] = pics, id = ++this.no;
    if (!this.worker) return null;
    const hit = await new Promise(r => {                // 4초 안에 답이 없으면 못 찾은 것으로 친다. 느린 폰에서 단추가 멈춘 채로 남지 않게 한다
      const late = setTimeout(() => { end(null); this.slip(); }, 4000), end = x => { clearTimeout(late); this.asks.delete(id); r(x); };
      this.asks.set(id, end); this.worker.postMessage({id, near, wide, full, sig: !!shot}, pics.filter(Boolean));
    });
    this.log.time(shot, performance.now() - t0); return hit;
  }
  // 조준점이 사람 위에 있는 동안 mark(true). 한 번에 한 화면만 보고, 못 찾으면 다음에 다른 화면을 본다. 폰이 덜 뜨거워진다
  async watch(going, mark) {
    if (this.watching) return; this.watching = true; let zoom = 0, miss = 2;
    while (going()) {
      if (!document.hidden && !this.hold && performance.now() - this.shotAt > 250) {
        const t = await this.look(false, zoom).catch(() => null);
        if (t) { miss = 0; if (t.cut) zoom = 1; } else { miss++; zoom = 1 - zoom; }
        mark(miss < 2 && !t?.close);
      }
      await wait(110);
    }
    mark(false); this.watching = false;
  }
  // 기억하기: 다섯 번 보고 옷 색 숫자의 평균을 낸다. 사람이 잘 안 보이면 null
  async snap(going) {
    this.hold = true; const got = [], until = performance.now() + 9000;
    for (let i = 0; i < 9 && got.length < 5 && performance.now() < until && going(); i++) { const t = await this.look(true).catch(() => null); if (t?.sig?.top && !t.close) got.push(t.sig); await wait(120); }
    this.hold = false; if (got.length < 3) return null;
    const mean = (list, k) => { const a = list.map(g => g[k]).filter(Boolean); return a.length < 3 ? null : a[0].map((_, i) => Math.round(a.reduce((s, x) => s + x[i], 0) / a.length * 1000) / 1000); }, both = list => ({top: mean(list, 'top'), leg: mean(list, 'leg')});
    const fine = got.filter(g => g.rough?.top); return fine.length < 3 ? both(got.map(g => g.rough?.top ? g.rough : g)) : {...both(fine), rough: both(fine.map(g => g.rough))};
  }
}

/* ---------- 옷 견주기 ---------- */
const blur = c => c.slice(0, 16).map((x, i, b) => i < 12 ? .5 * x + .25 * b[(i + 11) % 12] + .25 * b[(i + 1) % 12] : .6 * x + .2 * (i > 12 ? b[i - 1] : x) + .2 * (i < 15 ? b[i + 1] : x));   // 조명이 조금 달라도 같은 색으로 보게 번지게 한다
const same = (a, b) => { const x = blur(a), y = blur(b); return x.reduce((s, v, i) => s + Math.sqrt(v * y[i]), 0); };
const sq = x => x * x, lit = v => Math.log(v + .04);
// 두 옷이 얼마나 다른가. 0이면 같은 옷이다. 그늘이나 노란 조명은 윗옷과 바지에 똑같이 영향을 주므로, 둘이 함께 바뀐 만큼은 너그럽게 본다. 숫자는 _test/wear-score.mjs로 재서 정했다
export function gap(a, b) {
  if (a?.rough && b && !b.rough) a = a.rough; else if (b?.rough && a && !a.rough) b = b.rough;   // 한쪽만 몸 위치를 찾았으면 둘 다 어림잡은 값으로 견준다
  if (!a?.top || !b?.top) return 99;
  const t = [16, 17].map(i => a.top[i] - b.top[i]), v = lit(a.top[18]) - lit(b.top[18]), h = 1 - same(a.top, b.top), E = .08, C = .1, L = .18, X = .7;
  if (!a.leg || !b.leg) return (sq(t[0]) + sq(t[1])) / (E * E + C * C) + v * v / (L * L + X * X) + h / .12;
  const l = [16, 17].map(i => a.leg[i] - b.leg[i]), w = lit(a.leg[18]) - lit(b.leg[18]), two = (x, y, s, k) => sq(x - y) / (2 * s * s) + sq(x + y) / (2 * s * s + 4 * k * k);
  return two(t[0], l[0], E, C) + two(t[1], l[1], E, C) + two(v, w, L, X) + (h + .5 * (1 - same(a.leg, b.leg))) / .12;
}
export const far = (sig, v) => Math.min(gap(sig, v?.f), gap(sig, v?.b));   // 앞모습과 뒷모습 가운데 더 닮은 쪽
export const STRANGER = 14;                             // 이보다 다르면 기억한 사람이 아니다(_test/wear-duel.mjs로 재서 정했다)

/* ---------- 이번 대결 기록: 따로 시험하지 않아도 폰이 잘 도는지 알 수 있게 스스로 잰다. 밖으로 보내지 않는다 ---------- */
const sec = ms => (ms / 1000).toFixed(2) + '초';
export class Log {
  constructor(video, playing) {
    this.clear(); const f = now => { if (playing() && this.last) this.stop = Math.max(this.stop, now - this.last); this.last = playing() ? now : 0; video.requestVideoFrameCallback(f); };
    video.requestVideoFrameCallback?.(f); document.addEventListener('visibilitychange', () => this.last = 0); this.playing = playing;
  }
  clear() { Object.assign(this, {over: false, from: 0, last: 0, stop: 0, shots: 0, hits: 0, heads: 0, lost: 0, fixed: 0, took: [], pace: [], odd: []}); }
  time(shot, ms) {                                      // 쏠 때마다 걸린 시간과, 30초마다 사람 찾는 평균 속도
    if (!this.playing()) return; const now = performance.now(); this.from ||= now;
    if (shot) this.took.push(ms); else { const p = this.pace[Math.floor((now - this.from) / 30000)] ??= [0, 0]; p[0] += ms; p[1]++; }
  }
  show(el, lost) {
    const pace = this.pace.filter(p => p?.[1] > 9).map(([t, n]) => t / n), avg = a => a.reduce((x, y) => x + y, 0) / a.length;
    const rows = [['쏜 총알', `${this.shots}발`], ['명중', `${this.hits}발` + (this.heads ? `, 머리 ${this.heads}발` : '')]]; if (lost) rows.push([lost, `${this.lost}번`]);
    if (this.took.length) rows.push(['맞았는지 정한 시간', `${sec(avg(this.took))}, 늦을 때 ${sec(Math.max(...this.took))}`]);
    if (pace.length) rows.push(['사람 찾는 시간', pace.length > 1 ? `처음 ${sec(pace[0])}, 끝 ${sec(pace.at(-1))}` : sec(pace[0])]);
    if (this.stop) rows.push(['화면이 가장 오래 멈춤', sec(this.stop)]);
    if (this.odd.length) rows.push(['옷 차이', `${avg(this.odd).toFixed(1)}, 클 때 ${Math.max(...this.odd).toFixed(1)}`]);
    if (this.fixed) rows.push(['사람 찾기 다시 켬', `${this.fixed}번`]);
    el.replaceChildren(...rows.flatMap(([a, b]) => { const t = document.createElement('dt'), d = document.createElement('dd'); t.textContent = a; d.textContent = b; return [t, d]; })); el.hidden = false;
  }
}
