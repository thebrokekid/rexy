import { measureFace, measureShoulders } from './measure.js';
import { FilesetResolver, FaceLandmarker, PoseLandmarker } from '/mp/vision_bundle.mjs';

// The PS3 Eye appears as an ordinary webcam once the Bassquake driver is installed, so
// Windows can share it with Meet while Rexy watches. Rexy never falls back to another camera.
const W = 640, H = 480;
const FRAME_MS = 50;   // analyse 20 frames a second: enough for blinks, a third less work than 30
const POSE_MS = 500;   // shoulders move slowly
const canvas = new OffscreenCanvas(W, H), ctx = canvas.getContext('2d', { willReadFrequently: true });
let face, pose, track = null, reader = null, running = false;
let budget = 0, lastFrame = 0, lastRun = 0, lastPose = 0, stamp = 0, got = 0, done = 0, cost = 0, faces = 0, since = performance.now();

async function load() {
  const set = await FilesetResolver.forVisionTasks('/mp/wasm');
  const base = (f) => ({ baseOptions: { modelAssetPath: '/models/' + f, delegate: 'CPU' }, runningMode: 'VIDEO' });
  face = await FaceLandmarker.createFromOptions(set, { ...base('face_landmarker.task'), numFaces: 2, outputFaceBlendshapes: true, minFaceDetectionConfidence: 0.6, minFacePresenceConfidence: 0.6, minTrackingConfidence: 0.6 });
  pose = await PoseLandmarker.createFromOptions(set, { ...base('pose_landmarker_lite.task'), numPoses: 1, minPoseDetectionConfidence: 0.6, minPosePresenceConfidence: 0.6 });
}

function analyse(frame) {
  const t = performance.now();
  ctx.drawImage(frame, 0, 0, W, H);
  const img = ctx.getImageData(0, 0, W, H);
  stamp = Math.max(stamp + 1, Math.round(t));
  const r = face.detectForVideo(img, stamp);
  // Two faces means we cannot be sure whose posture this is: judge nobody.
  const s = { t: Date.now(), face: r.faceLandmarks.length === 1 ? measureFace(r.faceLandmarks[0], r.faceBlendshapes[0].categories, W, H) : null };
  if (s.face) faces++;
  if (t - lastPose >= POSE_MS) {
    lastPose = t;
    s.shoulders = s.face ? measureShoulders(pose.detectForVideo(img, stamp).landmarks[0], W, H) : null;
  }
  window.rexyEye.sample(s);
  done++; cost += performance.now() - t;
}

async function pump() {
  while (running) {
    const { value: frame, done: ended } = await reader.read();
    if (ended) break;
    got++;
    try {
      // Spend a time budget rather than skipping every other frame, so 30 fps in gives 20 out.
      const t = performance.now();
      budget = Math.min(FRAME_MS * 2, budget + (lastFrame ? t - lastFrame : FRAME_MS));
      lastFrame = t;
      if (budget >= FRAME_MS) { budget -= FRAME_MS; lastRun = t; analyse(frame); }
    } catch (e) {
      window.rexyEye.status({ error: 'analysis: ' + e.message });
    } finally { frame.close(); }
  }
  if (running) { running = false; window.rexyEye.status({ lost: 'camera stream ended' }); }
}

async function start() {
  // Labels are only visible once camera permission is granted; main grants it to this page only.
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  const eye = cams.find((d) => /PS3 ?Eye/i.test(d.label));
  if (!eye) throw Error('PS3 Eye camera not found');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { deviceId: { exact: eye.deviceId }, width: { exact: W }, height: { exact: H }, frameRate: { ideal: 30, max: 30 } },
  });
  track = stream.getVideoTracks()[0];
  track.addEventListener('ended', () => { if (running) { running = false; window.rexyEye.status({ lost: 'camera unplugged or taken' }); } });
  reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
  running = true;
  pump();
}

async function stop() {
  running = false;
  try { await reader?.cancel(); } catch { /* already gone */ }
  track?.stop();
}

setInterval(() => {
  const t = performance.now(), sec = (t - since) / 1000;
  if (running) window.rexyEye.status({ fps: done / sec, camFps: got / sec, ms: done ? cost / done : 0, faces });
  got = 0; done = 0; cost = 0; faces = 0; since = t;
}, 5000);

let stopping = null;
window.rexyEye.onStop(() => { stopping ??= stop().finally(() => window.rexyEye.status({ stopped: true })); });

try {
  await load();
  await start();
  window.rexyEye.status({ started: true });
} catch (e) {
  await stop();
  window.rexyEye.status({ lost: String((e && (e.message || e.name)) || e) });
}
