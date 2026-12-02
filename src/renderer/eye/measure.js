// Landmarks to plain measurements. MediaPipe z is scaled like x, smaller = nearer the camera.
const deg = (r) => r * 180 / Math.PI;

export function measureFace(l, shapes, w, h) {
  const p = (i) => ({ x: l[i].x * w, y: l[i].y * h, z: l[i].z * w });
  const top = p(10), chin = p(152), a = p(234), b = p(454);
  const d = (m, n) => Math.hypot(m.x - n.x, m.y - n.y, m.z - n.z);
  const score = (n) => (shapes.find((c) => c.categoryName === n) || { score: 0 }).score;
  return {
    size: Math.sqrt(d(top, chin) * d(a, b)),              // 3D, so turning does not shrink it
    pitch: deg(Math.atan2(chin.z - top.z, chin.y - top.y)), // forehead nearer = chin down
    yaw: deg(Math.atan2(b.z - a.z, b.x - a.x)),
    blink: Math.min(score('eyeBlinkLeft'), score('eyeBlinkRight')), // both eyes: a wink is not a blink
  };
}

export function measureShoulders(l, w, h) {
  if (!l) return null;
  const a = l[11], b = l[12];
  const ok = (p) => p.visibility > 0.8 && p.x > 0.01 && p.x < 0.99 && p.y > 0 && p.y < 0.97;
  if (!ok(a) || !ok(b)) return null;
  return { y: (a.y + b.y) / 2 * h, width: Math.hypot((a.x - b.x) * w, (a.y - b.y) * h) };
}
