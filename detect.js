// 카메라 화면 한가운데에 있는 사람을 휴대폰 안에서 찾는다. 사진은 저장하거나 보내지 않는다. eye.js가 이 파일을 따로 도는 일꾼으로 켠다.
import {FilesetResolver, ObjectDetector, PoseLandmarker} from './vendor/vision_bundle.mjs';
// 라이브러리가 사용 통계를 구글로 보내는 것을 막는다. 게임 파일 말고는 어디에도 접속하지 않는다.
const realFetch = self.fetch.bind(self);
self.fetch = (u, o) => new URL(u.url || u, self.location.href).origin === self.location.origin ? realFetch(u, o) : Promise.resolve(new Response('', {status: 200}));
const at = p => new URL(p, import.meta.url).href;
let model, body = null;
try {
  const files = await FilesetResolver.forVisionTasks(at('vendor'), true), open = (kind, file, more) => kind.createFromOptions(files, {baseOptions: {modelAssetPath: at('vendor/' + file), delegate: 'CPU'}, runningMode: 'IMAGE', ...more});
  model = await open(ObjectDetector, 'person.tflite', {categoryAllowlist: ['person'], scoreThreshold: 0.35, maxResults: 6});
  postMessage({ready: true});
  // 몸 위치(어깨, 팔, 엉덩이, 무릎) 찾기는 쏠 때와 기억할 때만 쓴다. 게임을 먼저 시작하게 하고 뒤에서 받는다. 받기 전이거나, 못 받았거나, 폰이 힘들어하면(#light) 상자로 어림잡는다
  if (self.location.hash !== '#light') (async () => {
    self.ModuleFactory = (await import('./vendor/vision_wasm_module_internal.js')).default;   // 라이브러리가 첫 도구를 열 때 비워 버려서 다시 채운다
    body = await open(PoseLandmarker, 'pose.task', {numPoses: 1, minPoseDetectionConfidence: .3, minPosePresenceConfidence: .3});
  })().catch(() => {}).finally(() => postMessage({body: !!body}));
} catch (e) { postMessage({error: String(e && e.message || e)}); }

// 가운데를 포함하는 상자를 찾는다. 좌표는 0~1. 멀리 있는 작은 사람은 조금 넉넉하게 봐 준다. 여럿이 겹치면 조준점이 몸 한가운데에 가까운 사람을 고른다.
function centre(img) {
  const s = img.width; let best = null;
  for (const d of model.detect(img).detections) {
    const b = d.boundingBox, x = b.originX / s, y = b.originY / s, w = b.width / s, h = b.height / s;
    const px = w < .2 ? .035 : -w * .08, py = h < .4 ? .02 : 0;
    if (x - px <= .5 && x + w + px >= .5 && y - py <= .5 && y + h + py >= .5) {
      const score = d.categories[0].score, fit = score - Math.abs(.5 - x - w / 2) / w * 1.6;
      if (!best || fit > best.fit) best = {x, y, w, h, score, fit};
    }
  }
  return best;
}

/* ---------- 몸 위치: 그 사람만 잘라 작은 그림에 놓고 찾는다 ---------- */
const N = 256, paper = new OffscreenCanvas(N, N), pen = paper.getContext('2d', {willReadFrequently: true});
const mid = (a, b) => ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2}), dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function place(img, box) {                              // 옆 사람이 잡히지 않게 상자 둘레만 남기고 가린다. 돌려주는 값은 0~1 좌표를 그림 좌표로 바꾸는 법과 사진이 있는 자리
  const s = img.width, mx = box.w * .1, my = box.h * .05, side = Math.max(box.w + 2 * mx, box.h + 2 * my) * 1.08, x0 = box.x + box.w / 2 - side / 2, y0 = box.y + box.h / 2 - side / 2, k = N / side;
  const l = Math.max(0, box.x - mx), t = Math.max(0, box.y - my), r = Math.min(1, box.x + box.w + mx), b = Math.min(1, box.y + box.h + my), to = (x, y) => ({x: (x - x0) * k, y: (y - y0) * k});
  const a = to(l, t), z = to(r, b); pen.fillStyle = '#888'; pen.fillRect(0, 0, N, N); pen.drawImage(img, l * s, t * s, (r - l) * s, (b - t) * s, a.x, a.y, z.x - a.x, z.y - a.y);
  return {to, k, l: a.x, t: a.y, r: z.x, b: z.y};
}
function joints(img, box) {
  if (!body) return null;
  const g = place(img, box), f = body.detect(paper).landmarks[0]; if (!f) return null;
  const p = f.map(q => ({x: q.x * N, y: q.y * N, v: q.visibility})), T = mid(p[11], p[12]), B = mid(p[23], p[24]), L = dist(T, B), a = g.to(box.x, box.y), z = g.to(box.x + box.w, box.y + box.h), h = z.y - a.y;
  // 어깨가 보이고, 그 자리가 상자 안이고, 몸통 길이가 상자와 어울릴 때만 믿는다
  if (Math.min(p[11].v, p[12].v) < .5 || T.x < a.x || T.x > z.x || T.y < a.y || T.y > a.y + h * .75 || L < h * .14 || L > h * 1.2) return null;
  return {g, p, T, B, L, ux: (B.x - T.x) / L, uy: (B.y - T.y) / L};
}
// 어깨선보다 위이고 얼굴 가까이면 머리
function onHead(j) {
  const a = j.g.to(.5, .5), t = ((a.x - j.T.x) * j.ux + (a.y - j.T.y) * j.uy) / j.L;
  return t < -.1 && dist(a, mid(j.p[7], j.p[8])) < j.L * .45;
}

/* ---------- 옷 색을 숫자로 바꾸기: 색 12칸, 밝기 4칸의 비율과 평균 색 진하기(가로, 세로)와 밝기만 센다. 얼굴은 보지 않고 사진은 남기지 않는다 ---------- */
function tally(x0, y0, x1, y1, take, least) {
  [x0, y0] = [x0, y0].map(v => Math.max(0, Math.round(v))); [x1, y1] = [x1, y1].map(v => Math.min(N, Math.round(v))); if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  const w = x1 - x0, d = pen.getImageData(x0, y0, w, y1 - y0).data, bin = new Array(16).fill(0); let sum = 0, sx = 0, sy = 0, sv = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (take && !take(x0 + i / 4 % w, y0 + Math.floor(i / 4 / w))) continue;
    const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, v = Math.max(r, g, b), c = v - Math.min(r, g, b), sat = v ? c / v : 0;
    const k = Math.min(1, Math.max(0, (sat - .18) / .2)) * Math.min(1, Math.max(0, (v - .12) / .12));   // 색이 뚜렷한 정도
    if (k) { const h = (v === r ? (g - b) / c + 6 : v === g ? (b - r) / c + 2 : (r - g) / c + 4) % 6 * 2, n = Math.floor(h), e = h - n; bin[n % 12] += k * (1 - e); bin[(n + 1) % 12] += k * e; }
    if (c) { const a = (v === r ? (g - b) / c : v === g ? (b - r) / c + 2 : (r - g) / c + 4) * Math.PI / 3, s = sat * Math.min(1, v / .2); sx += s * Math.cos(a); sy += s * Math.sin(a); } sv += v;
    const l = v * 3, m = Math.min(2, Math.floor(l)); bin[12 + m] += (1 - k) * (1 - l + m); bin[13 + m] += (1 - k) * (l - m); sum++;
  }
  return sum < least ? null : [...bin, sx, sy, sv].map(x => Math.round(x / sum * 1000) / 1000);
}
// 몸 위치를 찾았을 때: 어깨와 엉덩이 사이, 엉덩이와 무릎 사이만 센다. 폰을 들어 가슴 앞에 온 팔과 손은 뺀다
function dressed({g, p, T, B, L, ux, uy}) {
  const inside = (x, y) => x >= g.l && x < g.r && y >= g.t && y < g.b, sh = dist(p[11], p[12]) / 2, hip = Math.max(dist(p[23], p[24]) / 2, sh * .75);
  const along = (x, y, a, b) => { const dx = b.x - a.x, dy = b.y - a.y, t = ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1), c = Math.min(1, Math.max(0, t)); return [t, Math.hypot(x - a.x - c * dx, y - a.y - c * dy)]; };
  const chest = (x, y) => { const t = ((x - T.x) * ux + (y - T.y) * uy) / L, o = Math.abs((x - T.x) * uy - (y - T.y) * ux); return t > .12 && t < .88 && o < Math.max(.16 * L, (sh * (1 - t) + hip * t) * .8) && inside(x, y); };
  const arms = [[13, 15], [14, 16]].filter(([e, w]) => p[e].v > .5 && p[w].v > .5).map(([e, w]) => { const go = k => ({x: p[w].x + (p[w].x - p[e].x) * k, y: p[w].y + (p[w].y - p[e].y) * k}); return {e: p[e], tip: go(.35), hand: go(.2)}; });
  const open = (x, y) => arms.every(a => along(x, y, a.e, a.tip)[1] > .13 * L && Math.hypot(x - a.hand.x, y - a.hand.y) > .2 * L);
  const X = [p[11].x, p[12].x, p[23].x, p[24].x], Y = [p[11].y, p[12].y, p[23].y, p[24].y], box = [Math.min(...X) - .16 * L, Math.min(...Y), Math.max(...X) + .16 * L, Math.max(...Y)];
  const legs = [[23, 25], [24, 26]].filter(([, n]) => p[n].v > .5).map(([h, n]) => [p[h], p[n]]), pts = legs.flat();
  const leg = (x, y) => inside(x, y) && legs.some(([h, n]) => { const [t, o] = along(x, y, h, n); return t > .3 && t < .95 && o < .1 * L; });
  return {top: tally(...box, (x, y) => chest(x, y) && open(x, y), L * L * .08) || tally(...box, chest, 12),
          leg: legs.length ? tally(Math.min(...pts.map(q => q.x)) - .1 * L, Math.min(...pts.map(q => q.y)), Math.max(...pts.map(q => q.x)) + .1 * L, Math.max(...pts.map(q => q.y)), leg, L * L * .03) : null};
}
// 못 찾았을 때: 상자 크기로 가슴과 다리 자리를 어림잡는다
function guessed(img, box) {
  // 머리는 보이는데 발이 화면 끝에 닿으면 다리가 잘렸을 수 있다. 팔을 벌리면 상자가 넓어지므로 키는 조금만 늘려 잡고, 다리 자리를 믿기 어려우면 다리는 세지 않는다
  const g = place(img, box), cut = box.y > .02 && box.y + box.h > .98, tall = cut ? box.w * 2.6 : box.h, full = Math.max(box.h, Math.min(tall, box.h * 1.2));
  const part = (from, to) => { const a = g.to(box.x + box.w * .32, box.y + full * from), z = g.to(box.x + box.w * .68, box.y + full * to); return tally(Math.max(g.l, a.x), Math.max(g.t, a.y), Math.min(g.r, z.x), Math.min(g.b, z.y), null, 12); };
  return {top: part(.2, .46), leg: tall > box.h * 1.2 ? null : part(.56, .82)};
}

// near는 가운데를 2배로 당긴 화면(먼 사람용), wide는 넓은 화면, full은 줄이지 않은 넓은 화면. 조준할 때는 near나 wide 하나만 오고, 쏠 때(sig)는 셋 다 온다
onmessage = ({data: {id, near, wide, full, sig}}) => {
  let hit = null;
  try {
    const a = near ? centre(near) : null, cutoff = !!a && !(a.y > .02 && a.y + a.h < .98), b = wide && (!a || cutoff) ? centre(wide) : null, box = b || a;   // 몸이 잘렸거나 못 찾으면 넓은 화면으로 다시
    if (box) {
      const topSeen = box.y > .02, cut = box.y + box.h > .98, up = (.5 - box.y) / box.h;
      hit = {head: topSeen && box.h > box.w * .9 && up < (cut ? .22 : .17),  // 머리는 키의 위쪽 1/6쯤
             close: !!b && b.w > .55 && b.h > .96, cut: cutoff && !b, score: box.score};
      if (sig && !hit.close) {
        const [img, spot] = b ? [full || wide, b] : full ? [full, {x: .25 + a.x / 2, y: .25 + a.y / 2, w: a.w / 2, h: a.h / 2}] : [near, a], j = joints(img, spot);
        if (j) hit.head = onHead(j); hit.sig = j ? dressed(j) : guessed(img, spot); if (j) hit.sig.rough = guessed(img, spot);   // rough: 어림잡은 값. 몸 위치를 못 찾은 옷과 견줄 때 쓴다
      }
    }
  } catch (e) { postMessage({id, error: String(e && e.message || e)}); return; }
  finally { for (const x of [near, wide, full]) x?.close(); }
  postMessage({id, hit});
};
