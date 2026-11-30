/* global window */
(function () {
  'use strict';

  /**
   * Builds the EyePlus dinosaur as inline SVG.
   *
   * Every silhouette shape is drawn twice: once with a very fat ink stroke,
   * then again filled on top. That fuses overlapping ellipses into one clean
   * outline, so the whole animal reads as a single die-cut sticker instead of
   * a pile of outlined blobs.
   */

  const BODY = [
    { t: 'ellipse', cx: 42, cy: 170, rx: 46, ry: 24, rot: -22 },   // tail
    { t: 'rect', x: 80, y: 192, w: 32, h: 40, r: 15 },             // back leg
    { t: 'rect', x: 130, y: 194, w: 32, h: 38, r: 15 },            // front leg
    { t: 'ellipse', cx: 112, cy: 165, rx: 64, ry: 54 },            // body
    { t: 'ellipse', cx: 158, cy: 124, rx: 32, ry: 44 },            // neck
    { t: 'ellipse', cx: 166, cy: 156, rx: 25, ry: 14, rot: 20 },   // arm
    { t: 'ellipse', cx: 190, cy: 72, rx: 56, ry: 49 },             // head
    { t: 'ellipse', cx: 234, cy: 90, rx: 28, ry: 23 },             // snout
  ];

  const SPIKES = [
    { t: 'poly', pts: '58,142 74,96 92,140' },
    { t: 'poly', pts: '88,132 106,80 126,128' },
    { t: 'poly', pts: '112,122 128,78 146,118' },
  ];

  const HORNS = [
    { t: 'poly', pts: '168,34 176,-6 192,30' },
    { t: 'poly', pts: '200,28 214,-8 224,26' },
  ];

  const WING = [{ t: 'ellipse', cx: 90, cy: 98, rx: 44, ry: 29, rot: -38 }];

  const VARIANTS = {
    dino:   { body: 'var(--green)', belly: '#8FE88B', spike: 'var(--orange)' },
    strict: { body: 'var(--green)', belly: '#8FE88B', spike: 'var(--pink)' },
    dragon: { body: 'var(--red)',   belly: '#FF8B7E', spike: 'var(--yellow)',
              horn: 'var(--cream)', wing: '#D93726' },
  };

  function shape(s, attrs) {
    const a = attrs || '';
    if (s.t === 'ellipse') {
      const rot = s.rot ? ` transform="rotate(${s.rot} ${s.cx} ${s.cy})"` : '';
      return `<ellipse cx="${s.cx}" cy="${s.cy}" rx="${s.rx}" ry="${s.ry}"${rot} ${a}/>`;
    }
    if (s.t === 'rect') {
      return `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="${s.r}" ${a}/>`;
    }
    return `<polygon points="${s.pts}" ${a}/>`;
  }

  const draw = (list, attrs) => list.map((s) => shape(s, attrs)).join('');

  function dinoMarkup(options) {
    const opts = options || {};
    const variant = opts.variant || 'dino';
    const uid = opts.uid || 'd' + Math.random().toString(36).slice(2, 8);
    const p = VARIANTS[variant] || VARIANTS.dino;
    const isDragon = variant === 'dragon';

    // Back-to-front, so the fill pass layers correctly.
    const groups = [];
    if (isDragon) groups.push({ shapes: WING, fill: p.wing });
    if (isDragon) groups.push({ shapes: HORNS, fill: p.horn });
    groups.push({ shapes: SPIKES, fill: p.spike });
    groups.push({ shapes: BODY, fill: p.body });

    const inkPass = groups
      .map((g) => draw(g.shapes, 'fill="var(--ink)" stroke="var(--ink)" stroke-width="15" stroke-linejoin="round"'))
      .join('');
    const fillPass = groups.map((g) => draw(g.shapes, `fill="${g.fill}"`)).join('');

    return `
<svg class="dino-svg variant-${variant}" viewBox="-6 -14 282 258" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <clipPath id="eye-${uid}"><ellipse cx="192" cy="62" rx="19" ry="21"/></clipPath>
  </defs>
  <g class="dino-root">
    <g class="silhouette">${inkPass}${fillPass}</g>
    <ellipse class="belly" cx="118" cy="182" rx="40" ry="31" fill="${p.belly}" opacity=".55"/>
    <g class="head">
      <g clip-path="url(#eye-${uid})">
        <ellipse cx="192" cy="62" rx="19" ry="21" fill="#FFFDF7"/>
        <circle class="pupil" cx="198" cy="65" r="8.5" fill="var(--ink)"/>
        <circle cx="202" cy="60" r="3" fill="#FFFDF7"/>
        <rect class="lid" x="168" y="38" width="50" height="54" fill="${p.body}"/>
      </g>
      <ellipse cx="192" cy="62" rx="19" ry="21" fill="none" stroke="var(--ink)" stroke-width="5"/>
      <path class="brow" d="M174 32 L212 44" stroke="var(--ink)" stroke-width="7" stroke-linecap="round" fill="none"/>
      <circle cx="250" cy="84" r="4" fill="var(--ink)"/>
      <path d="M214 106 Q234 118 254 103" stroke="var(--ink)" stroke-width="5"
            stroke-linecap="round" fill="none" opacity=".85"/>
    </g>
  </g>
</svg>`;
  }

  /** Cue poses collapse onto a handful of animation families. */
  const POSE_CLASS = {
    blink: 'pose-blink',
    squeeze: 'pose-squeeze',
    'sit-up': 'pose-posture',
    feet: 'pose-posture',
    chin: 'pose-posture',
    'lean-back': 'pose-posture',
    jaw: 'pose-posture',
    shoulders: 'pose-shoulders',
    neck: 'pose-neck',
    lookaway: 'pose-lookaway',
    cheer: 'pose-cheer',
  };

  const poseClass = (pose) => POSE_CLASS[pose] || 'pose-blink';

  window.EyePlusDino = { dinoMarkup, poseClass };
})();
