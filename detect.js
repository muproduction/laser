// 카메라 화면 한가운데에 사람이 있는지 휴대폰 안에서 확인한다. 사진은 저장하거나 보내지 않는다.
import {FilesetResolver, ObjectDetector} from './vendor/vision_bundle.mjs';
// 라이브러리가 사용 통계를 구글로 보내는 것을 막는다. 게임 파일 말고는 어디에도 접속하지 않는다.
const realFetch = self.fetch.bind(self);
self.fetch = (u, o) => new URL(u.url || u, self.location.href).origin === self.location.origin ? realFetch(u, o) : Promise.resolve(new Response('', {status: 200}));
const at = p => new URL(p, import.meta.url).href;
let model;
try {
  const files = await FilesetResolver.forVisionTasks(at('vendor'), true);
  model = await ObjectDetector.createFromOptions(files, {
    baseOptions: {modelAssetPath: at('vendor/person.tflite'), delegate: 'CPU'},
    runningMode: 'IMAGE', categoryAllowlist: ['person'], scoreThreshold: 0.35, maxResults: 6
  });
  postMessage({ready: true});
} catch (e) { postMessage({error: String(e && e.message || e)}); }

// 가운데를 포함하는 상자를 찾는다. 좌표는 0~1. 멀리 있는 작은 사람은 조금 넉넉하게 봐 준다.
function centre(img) {
  const s = img.width; let best = null;
  for (const d of model.detect(img).detections) {
    const b = d.boundingBox, x = b.originX / s, y = b.originY / s, w = b.width / s, h = b.height / s;
    const px = w < .2 ? .035 : -w * .08, py = h < .4 ? .02 : 0;
    if (x - px <= .5 && x + w + px >= .5 && y - py <= .5 && y + h + py >= .5) {
      const score = d.categories[0].score;
      if (!best || score > best.score) best = {x, y, w, h, score};
    }
  }
  return best;
}
// 옷 색을 숫자로 바꾼다(팀전용): 가슴과 다리에서 색 12칸, 밝기 4칸의 비율과 평균 색 진하기(가로, 세로)와 밝기만 센다. 얼굴은 보지 않고 사진은 남기지 않는다.
const paper = new OffscreenCanvas(320, 320), pen = paper.getContext('2d', {willReadFrequently: true});
function clothes(img, box) {
  const s = img.width; pen.drawImage(img, 0, 0);
  // 머리는 보이는데 발이 화면 끝에 닿으면 다리가 잘렸을 수 있다. 팔을 벌리면 상자가 넓어지므로 키는 조금만 늘려 잡고, 다리 자리를 믿기 어려우면 다리는 세지 않는다
  const cut = box.y > .02 && box.y + box.h > .98, tall = cut ? box.w * 2.6 : box.h, full = Math.max(box.h, Math.min(tall, box.h * 1.2));
  const part = (from, to) => {
    const x0 = Math.max(0, Math.round((box.x + box.w * .32) * s)), x1 = Math.min(s, Math.round((box.x + box.w * .68) * s)), y0 = Math.max(0, Math.round((box.y + full * from) * s)), y1 = Math.min(s, Math.round((box.y + full * to) * s));
    if (x1 - x0 < 3 || y1 - y0 < 4) return null;
    const d = pen.getImageData(x0, y0, x1 - x0, y1 - y0).data, bin = new Array(16).fill(0); let sum = 0, sx = 0, sy = 0, sv = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, v = Math.max(r, g, b), c = v - Math.min(r, g, b), sat = v ? c / v : 0;
      const k = Math.min(1, Math.max(0, (sat - .18) / .2)) * Math.min(1, Math.max(0, (v - .12) / .12));   // 색이 뚜렷한 정도
      if (k) { const h = (v === r ? (g - b) / c + 6 : v === g ? (b - r) / c + 2 : (r - g) / c + 4) % 6 * 2, n = Math.floor(h), e = h - n; bin[n % 12] += k * (1 - e); bin[(n + 1) % 12] += k * e; }
      if (c) { const a = (v === r ? (g - b) / c : v === g ? (b - r) / c + 2 : (r - g) / c + 4) * Math.PI / 3, s = sat * Math.min(1, v / .2); sx += s * Math.cos(a); sy += s * Math.sin(a); } sv += v;
      const l = v * 3, m = Math.min(2, Math.floor(l)); bin[12 + m] += (1 - k) * (1 - l + m); bin[13 + m] += (1 - k) * (l - m); sum++;
    }
    return [...bin, sx, sy, sv].map(x => Math.round(x / sum * 1000) / 1000);
  };
  return {top: part(.2, .46), leg: tall > box.h * 1.2 ? null : part(.56, .82)};
}
onmessage = ({data: {id, near, wide, sig}}) => {
  let hit = null;
  try {
    const a = centre(near);                       // 가운데를 2배로 당긴 화면: 먼 사람용
    const b = a && a.y > .02 && a.y + a.h < .98 ? null : centre(wide); // 몸이 잘렸거나 못 찾으면 넓은 화면으로 다시
    const box = b || a;
    if (box) {
      const topSeen = box.y > .02, cut = box.y + box.h > .98, up = (.5 - box.y) / box.h;
      hit = {head: topSeen && box.h > box.w * .9 && up < (cut ? .22 : .17),  // 머리는 키의 위쪽 1/6쯤
             close: !!b && b.w > .55 && b.h > .96, score: box.score};
      if (sig) hit.sig = clothes(b ? wide : near, box);
    }
  } catch (e) { postMessage({id, error: String(e && e.message || e)}); return; }
  finally { near.close(); wide.close(); }
  postMessage({id, hit});
};
