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
onmessage = ({data: {id, near, wide}}) => {
  let hit = null;
  try {
    const a = centre(near);                       // 가운데를 2배로 당긴 화면: 먼 사람용
    const b = a && a.y > .02 && a.y + a.h < .98 ? null : centre(wide); // 몸이 잘렸거나 못 찾으면 넓은 화면으로 다시
    const box = b || a;
    if (box) {
      const topSeen = box.y > .02, cut = box.y + box.h > .98, up = (.5 - box.y) / box.h;
      hit = {head: topSeen && box.h > box.w * .9 && up < (cut ? .22 : .17),  // 머리는 키의 위쪽 1/6쯤
             close: !!b && b.w > .55 && b.h > .96, score: box.score};
    }
  } catch (e) { postMessage({id, error: String(e && e.message || e)}); return; }
  finally { near.close(); wide.close(); }
  postMessage({id, hit});
};
