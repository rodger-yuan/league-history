// A 3D league trophy: a gold football carrying a portrait medallion, standing
// on a five-sided base. Each side is a column of five plates, newest champion
// at the top; the next five years are on the next side round.
// Drag to turn it; click a plate to open that season.
//
// Loaded on demand (it pulls in three.js), and only draws a frame when
// something is actually moving.

import * as THREE from "three";
import { RoomEnvironment } from "./vendor/RoomEnvironment.js";

const FACES = 5;
const ROWS = 4;
const PLATE_W = 1.34;
const PLATE_H = 0.78;
const PLATE_PX = 800;
const STEP = (Math.PI * 2) / FACES;
const DISPLAY = '"Avenir Next Condensed", "Arial Narrow", "Roboto Condensed", system-ui, sans-serif';

// ---------------------------------------------------------------------------
// Painted textures
// ---------------------------------------------------------------------------

function canvasTexture(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// A well-loved stuffed panda, seams and button eyes included.
function pandaTexture() {
  return canvasTexture(512, 512, (g, w, h) => {
    const bg = g.createRadialGradient(256, 200, 40, 256, 256, 340);
    bg.addColorStop(0, "#f0a35e");
    bg.addColorStop(1, "#8f3f2a");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);

    const plush = (x, y, rx, ry, light, dark, rot = 0) => {
      const grad = g.createRadialGradient(x - rx * 0.3, y - ry * 0.35, rx * 0.1, x, y, Math.max(rx, ry) * 1.15);
      grad.addColorStop(0, light);
      grad.addColorStop(1, dark);
      g.fillStyle = grad;
      g.beginPath();
      g.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
      g.fill();
    };
    const BLACK = ["#4a4a52", "#17171b"];
    const WHITE = ["#ffffff", "#d9d4cb"];

    // Body and arms peeking up from the bottom.
    plush(256, 520, 170, 130, ...WHITE);
    plush(112, 470, 64, 92, ...BLACK, 0.5);
    plush(400, 470, 64, 92, ...BLACK, -0.5);

    // Ears, then the big round head.
    plush(128, 132, 62, 60, ...BLACK);
    plush(384, 132, 62, 60, ...BLACK);
    plush(128, 138, 30, 28, "#6a6a73", "#33333a");
    plush(384, 138, 30, 28, "#6a6a73", "#33333a");
    plush(256, 262, 182, 166, ...WHITE);

    // Centre seam with stitches, the giveaway that it is a toy.
    g.strokeStyle = "rgba(120,110,95,.55)";
    g.lineWidth = 3;
    g.setLineDash([9, 8]);
    g.beginPath();
    g.moveTo(256, 100);
    g.quadraticCurveTo(262, 170, 256, 236);
    g.stroke();
    g.setLineDash([]);

    // Eye patches and shiny button eyes.
    plush(184, 246, 50, 62, ...BLACK, 0.45);
    plush(328, 246, 50, 62, ...BLACK, -0.45);
    for (const x of [190, 322]) {
      g.fillStyle = "#0b0b0d";
      g.beginPath();
      g.arc(x, 244, 19, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "#5b5b66";
      g.lineWidth = 3;
      g.stroke();
      g.fillStyle = "#fff";
      g.beginPath();
      g.arc(x - 6, 237, 6, 0, Math.PI * 2);
      g.fill();
    }

    // Muzzle, nose and a stitched smile.
    plush(256, 322, 66, 50, "#ffffff", "#e9e4da");
    g.fillStyle = "#17171b";
    g.beginPath();
    g.moveTo(232, 300);
    g.quadraticCurveTo(256, 290, 280, 300);
    g.quadraticCurveTo(256, 334, 232, 300);
    g.fill();
    g.strokeStyle = "#17171b";
    g.lineWidth = 4;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(256, 322);
    g.lineTo(256, 338);
    g.moveTo(228, 338);
    g.quadraticCurveTo(242, 354, 256, 338);
    g.quadraticCurveTo(270, 354, 284, 338);
    g.stroke();

    // Blush and a red bow.
    for (const x of [140, 372]) {
      const blush = g.createRadialGradient(x, 318, 3, x, 318, 34);
      blush.addColorStop(0, "rgba(246,140,150,.55)");
      blush.addColorStop(1, "rgba(246,140,150,0)");
      g.fillStyle = blush;
      g.beginPath();
      g.arc(x, 318, 34, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = "#d32f45";
    for (const dir of [-1, 1]) {
      g.beginPath();
      g.moveTo(256, 438);
      g.quadraticCurveTo(256 + dir * 60, 392, 256 + dir * 92, 420);
      g.quadraticCurveTo(256 + dir * 100, 452, 256 + dir * 88, 478);
      g.quadraticCurveTo(256 + dir * 50, 470, 256, 438);
      g.fill();
    }
    g.fillStyle = "#a81f33";
    g.beginPath();
    g.arc(256, 440, 20, 0, Math.PI * 2);
    g.fill();
  });
}

const PORTRAITS = { lindsay: portraitTexture, panda: pandaTexture };

// The portrait on the medallion: a cheerful, round-faced blonde woman.
function portraitTexture() {
  return canvasTexture(512, 512, (g, w, h) => {
    const bg = g.createRadialGradient(256, 210, 40, 256, 256, 330);
    bg.addColorStop(0, "#3f8f96");
    bg.addColorStop(1, "#123a44");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);

    const hair = g.createLinearGradient(0, 60, 0, 480);
    hair.addColorStop(0, "#ffe07a");
    hair.addColorStop(0.55, "#f3c64a");
    hair.addColorStop(1, "#d79f22");

    // Hair behind the head, falling in waves to the shoulders.
    g.fillStyle = hair;
    g.beginPath();
    g.moveTo(256, 52);
    g.bezierCurveTo(88, 40, 44, 210, 70, 330);
    g.bezierCurveTo(50, 400, 84, 470, 128, 512);
    g.lineTo(384, 512);
    g.bezierCurveTo(428, 470, 462, 400, 442, 330);
    g.bezierCurveTo(468, 210, 424, 40, 256, 52);
    g.fill();

    // Shoulders and neckline.
    g.fillStyle = "#c2385f";
    g.beginPath();
    g.ellipse(256, 540, 230, 110, 0, 0, Math.PI * 2);
    g.fill();
    const skin = g.createRadialGradient(236, 240, 30, 256, 280, 210);
    skin.addColorStop(0, "#ffe2c8");
    skin.addColorStop(1, "#f2bf9b");
    g.fillStyle = skin;
    g.beginPath();
    g.ellipse(256, 452, 70, 60, 0, 0, Math.PI * 2);
    g.fill();

    // A soft, full face: widest through the cheeks.
    g.beginPath();
    g.moveTo(256, 108);
    g.bezierCurveTo(350, 108, 392, 180, 394, 262);
    g.bezierCurveTo(398, 350, 340, 424, 256, 426);
    g.bezierCurveTo(172, 424, 114, 350, 118, 262);
    g.bezierCurveTo(120, 180, 162, 108, 256, 108);
    g.fill();
    g.strokeStyle = "rgba(190,120,85,.35)";
    g.lineWidth = 3;
    g.beginPath();
    g.arc(256, 360, 66, 0.2 * Math.PI, 0.8 * Math.PI);
    g.stroke();

    // Side-swept fringe.
    g.fillStyle = hair;
    g.beginPath();
    g.moveTo(120, 250);
    g.bezierCurveTo(104, 120, 220, 70, 300, 92);
    g.bezierCurveTo(250, 130, 190, 170, 120, 250);
    g.fill();
    g.beginPath();
    g.moveTo(392, 250);
    g.bezierCurveTo(408, 140, 340, 84, 286, 90);
    g.bezierCurveTo(330, 120, 372, 170, 392, 250);
    g.fill();
    g.strokeStyle = "rgba(170,115,10,.45)";
    g.lineWidth = 3;
    for (const [x1, y1, cx, cy, x2, y2] of [
      [150, 190, 200, 120, 280, 98],
      [96, 300, 70, 380, 120, 470],
      [416, 300, 442, 380, 392, 470],
      [366, 190, 350, 130, 300, 100],
    ]) {
      g.beginPath();
      g.moveTo(x1, y1);
      g.quadraticCurveTo(cx, cy, x2, y2);
      g.stroke();
    }

    // Rosy cheeks.
    for (const x of [176, 336]) {
      const blush = g.createRadialGradient(x, 318, 4, x, 318, 46);
      blush.addColorStop(0, "rgba(244,120,130,.55)");
      blush.addColorStop(1, "rgba(244,120,130,0)");
      g.fillStyle = blush;
      g.beginPath();
      g.arc(x, 318, 46, 0, Math.PI * 2);
      g.fill();
    }

    // Eyes, brows and lashes.
    for (const x of [204, 308]) {
      g.fillStyle = "#fff";
      g.beginPath();
      g.ellipse(x, 256, 24, 17, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#3f8fd0";
      g.beginPath();
      g.arc(x, 257, 12, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#14202b";
      g.beginPath();
      g.arc(x, 257, 6, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#fff";
      g.beginPath();
      g.arc(x + 4, 252, 3, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "#4a3320";
      g.lineWidth = 4;
      g.lineCap = "round";
      g.beginPath();
      g.ellipse(x, 256, 25, 18, 0, 1.08 * Math.PI, 1.92 * Math.PI);
      g.stroke();
      g.strokeStyle = "#b98a2e";
      g.lineWidth = 6;
      g.beginPath();
      g.arc(x, 250, 34, 1.22 * Math.PI, 1.78 * Math.PI);
      g.stroke();
    }

    // Nose and a wide smile.
    g.strokeStyle = "rgba(185,110,80,.7)";
    g.lineWidth = 4;
    g.beginPath();
    g.arc(256, 300, 12, 0.15 * Math.PI, 0.85 * Math.PI);
    g.stroke();
    g.fillStyle = "#b8324f";
    g.beginPath();
    g.moveTo(208, 344);
    g.quadraticCurveTo(256, 362, 304, 344);
    g.quadraticCurveTo(256, 404, 208, 344);
    g.fill();
    g.fillStyle = "#fff";
    g.beginPath();
    g.moveTo(218, 349);
    g.quadraticCurveTo(256, 362, 294, 349);
    g.quadraticCurveTo(256, 372, 218, 349);
    g.fill();
  });
}

function brushedGold(g, w, h, tone = 1) {
  const grad = g.createLinearGradient(0, 0, w, h);
  const stops = [
    [0, [255, 232, 160]],
    [0.3, [231, 184, 84]],
    [0.55, [255, 226, 150]],
    [0.8, [205, 152, 52]],
    [1, [240, 200, 110]],
  ];
  for (const [at, rgb] of stops) grad.addColorStop(at, `rgb(${rgb.map((v) => Math.round(v * tone)).join(",")})`);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  // Fine horizontal brushing.
  for (let y = 0; y < h; y += 2) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? "255,255,255" : "90,55,0"},${Math.random() * 0.07})`;
    g.fillRect(0, y, w, 1);
  }
  g.strokeStyle = "rgba(90,58,6,.55)";
  g.lineWidth = 6;
  g.strokeRect(10, 10, w - 20, h - 20);
  g.strokeStyle = "rgba(255,246,210,.6)";
  g.lineWidth = 2;
  g.strokeRect(17, 17, w - 34, h - 34);
}

function fitText(g, text, maxWidth, size, weight = 800) {
  do {
    g.font = `${weight} ${size}px ${DISPLAY}`;
    size -= 4;
  } while (g.measureText(text).width > maxWidth && size > 20);
}

function engrave(g, text, x, y) {
  g.fillStyle = "rgba(255,244,205,.75)";
  g.fillText(text, x + 1.5, y + 2);
  g.fillStyle = "#2c1d05";
  g.fillText(text, x, y);
}

function platePlate(entry) {
  // Same proportions as the plate it is mapped onto, so the lettering isn't stretched.
  return canvasTexture(PLATE_PX, Math.round((PLATE_PX * PLATE_H) / PLATE_W), (g, w, h) => {
    brushedGold(g, w, h, entry ? 1 : 0.8);
    if (!entry) return;
    g.textAlign = "center";
    g.textBaseline = "middle";
    fitText(g, String(entry.year), w - 260, 168);
    engrave(g, String(entry.year), w / 2, h * 0.2);
    const owner = entry.owner.toUpperCase();
    fitText(g, owner, w - (entry.asterisk ? 420 : 250), 150, 800);
    if (entry.asterisk) {
      // A big red asterisk after the name of a shared title.
      const nameW = g.measureText(owner).width;
      const nameFont = g.font;
      engrave(g, owner, w / 2 - 66, h * 0.54);
      g.font = `900 230px ${DISPLAY}`;
      g.textAlign = "left";
      const ax = w / 2 - 66 + nameW / 2 + 8;
      const ay = h * 0.54 + 44;
      g.fillStyle = "rgba(60,0,0,.55)";
      g.fillText("*", ax + 3, ay + 4);
      g.fillStyle = "#d4141c";
      g.fillText("*", ax, ay);
      g.textAlign = "center";
      g.font = nameFont;
    } else engrave(g, owner, w / 2, h * 0.54);
    if (entry.titleLabel) {
      g.font = `800 76px ${DISPLAY}`;
      g.letterSpacing = "8px";
      engrave(g, entry.titleLabel.toUpperCase(), w / 2, h * 0.85);
      g.letterSpacing = "0px";
    }
    // A dark "open" button at the right edge: the sign that the plate is clickable.
    const cx = w - 74;
    const cy = h / 2;
    g.fillStyle = "rgba(24,16,6,.88)";
    g.beginPath();
    g.arc(cx, cy, 42, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "#ffe9a8";
    g.lineWidth = 11;
    g.lineCap = "round";
    g.lineJoin = "round";
    g.beginPath();
    g.moveTo(cx - 10, cy - 19);
    g.lineTo(cx + 11, cy);
    g.lineTo(cx - 10, cy + 19);
    g.stroke();
  });
}

function titlePlate(name) {
  return canvasTexture(768, 256, (g, w, h) => {
    brushedGold(g, w, h);
    g.textAlign = "center";
    g.textBaseline = "middle";
    fitText(g, name.toUpperCase(), w - 110, 132);
    engrave(g, name.toUpperCase(), w / 2, h / 2 + 4);
  });
}

// Pebbled grain for the football, as a bump map.
function grainTexture() {
  const t = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = "#808080";
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 5200; i++) {
      const v = 90 + Math.random() * 90;
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.beginPath();
      g.arc(Math.random() * w, Math.random() * h, 1 + Math.random() * 1.6, 0, Math.PI * 2);
      g.fill();
    }
  });
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(5, 3);
  return t;
}

function shadowTexture() {
  return canvasTexture(256, 256, (g) => {
    const r = g.createRadialGradient(128, 128, 10, 128, 128, 128);
    r.addColorStop(0, "rgba(0,0,0,.7)");
    r.addColorStop(0.55, "rgba(0,0,0,.28)");
    r.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = r;
    g.fillRect(0, 0, 256, 256);
  });
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

// A prism with a flat face (not a corner) pointing at the viewer.
function octagon(radius, height) {
  const geo = new THREE.CylinderGeometry(radius, radius, height, FACES, 1);
  geo.rotateY(STEP / 2);
  return geo;
}
const apothem = (radius) => radius * Math.cos(Math.PI / FACES);
const sideLength = (radius) => 2 * radius * Math.sin(Math.PI / FACES);

function onFace(mesh, face, radius, y) {
  const a = face * STEP;
  mesh.position.set(Math.sin(a) * (apothem(radius) + 0.012), y, Math.cos(a) * (apothem(radius) + 0.012));
  mesh.rotation.y = a;
  return mesh;
}

function buildTrophy({ name, champions, portrait: portraitKind }) {
  const root = new THREE.Group();

  const gold = new THREE.MeshPhysicalMaterial({ color: 0xf2bd52, metalness: 1, roughness: 0.2, clearcoat: 0.4, clearcoatRoughness: 0.25 });
  const paleGold = new THREE.MeshStandardMaterial({ color: 0xfff0c4, metalness: 0.85, roughness: 0.3 });
  const ebony = new THREE.MeshPhysicalMaterial({ color: 0x0d0b0a, metalness: 0.1, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.08 });
  const plateMat = (map) =>
    new THREE.MeshStandardMaterial({ map, metalness: 0.55, roughness: 0.42, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0 });

  // Champions arrive newest first. Each side holds a column of ROWS plates,
  // newest at the top, and the next ROWS years continue on the next side.
  // Plates without a champion yet are left blank.
  const rows = ROWS;
  const rowH = PLATE_H + 0.14;
  const plates = [];
  const baseR = 1.62;
  const baseH = rows * rowH + 0.22;
  let y = 0;

  const add = (geo, mat, atY) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.y = atY;
    root.add(m);
    return m;
  };

  // Footing, the plaque tier, and its trim.
  add(octagon(baseR + 0.12, 0.14), gold, (y += 0.07));
  y += 0.07;
  add(octagon(baseR, baseH), ebony, y + baseH / 2);
  const plateGeo = new THREE.PlaneGeometry(PLATE_W, PLATE_H);
  for (let row = 0; row < rows; row++) {
    for (let face = 0; face < FACES; face++) {
      const index = face * ROWS + row;
      const entry = champions[index] || null;
      const plate = new THREE.Mesh(plateGeo, plateMat(platePlate(entry)));
      if (entry) {
        plate.userData.index = index;
        plates.push(plate);
      }
      root.add(onFace(plate, face, baseR, y + baseH - 0.11 - rowH * (row + 0.5)));
    }
  }
  y += baseH;
  add(octagon(baseR + 0.07, 0.08), gold, y + 0.04);
  y += 0.08;

  // The name tier.
  const nameR = 1.16;
  const nameH = 0.5;
  add(octagon(nameR, nameH), ebony, y + nameH / 2);
  const titleGeo = new THREE.PlaneGeometry(sideLength(nameR) * 0.7, nameH * 0.62);
  const titleMat = plateMat(titlePlate(name));
  for (let face = 0; face < FACES; face++) root.add(onFace(new THREE.Mesh(titleGeo, titleMat), face, nameR, y + nameH / 2));
  y += nameH;
  add(octagon(nameR + 0.06, 0.07), gold, y + 0.035);
  y += 0.07;

  // A turned column that flares into a cradle for the ball.
  const stemH = 1.0;
  const profile = [
    [0.86, 0], [0.84, 0.05], [0.5, 0.12], [0.3, 0.2], [0.2, 0.34], [0.17, 0.5],
    [0.2, 0.62], [0.3, 0.7], [0.2, 0.76], [0.24, 0.86], [0.36, 0.95], [0.42, stemH],
  ].map(([r, h]) => new THREE.Vector2(r, h));
  add(new THREE.LatheGeometry(profile, 72), gold, y);
  y += stemH;

  // The football: a lathe-turned spheroid with pointed ends, lying on its side.
  const R = 0.62;
  const L = 1.1;
  const radiusAt = (x) => R * Math.pow(Math.cos((Math.PI * x) / (2 * L)), 0.78);
  const ballProfile = [];
  for (let i = 0; i <= 56; i++) {
    const x = -L + (2 * L * i) / 56;
    ballProfile.push(new THREE.Vector2(Math.max(radiusAt(x), 0.0001), x));
  }
  const ballGeo = new THREE.LatheGeometry(ballProfile, 96);
  ballGeo.rotateZ(Math.PI / 2);
  const ball = new THREE.Group();
  const leather = gold.clone();
  leather.bumpMap = grainTexture();
  leather.bumpScale = 0.6;
  leather.roughness = 0.3;
  ball.add(new THREE.Mesh(ballGeo, leather));

  // Stripes near each end.
  for (const x of [-0.74, 0.74]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radiusAt(x) + 0.004, 0.026, 12, 72), paleGold);
    ring.rotation.y = Math.PI / 2;
    ring.position.x = x;
    ball.add(ring);
  }
  // Laces along the top seam.
  const lace = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.035, 0.05), paleGold);
  lace.position.y = R + 0.004;
  ball.add(lace);
  for (let i = -3; i <= 3; i++) {
    const x = i * 0.095;
    const stitch = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.04, 0.2), paleGold);
    stitch.position.set(x, radiusAt(x) + 0.012, 0);
    ball.add(stitch);
  }

  // Portrait medallions on both sides, so one always shows as it turns.
  const tilt = 0.3;
  const portraitMap = (PORTRAITS[portraitKind] || portraitTexture)();
  // The cylinder cap's texture axes come out a quarter-turn off once it faces forward.
  portraitMap.center.set(0.5, 0.5);
  portraitMap.rotation = Math.PI / 2;
  const portrait = new THREE.MeshStandardMaterial({ map: portraitMap, metalness: 0, roughness: 0.55 });
  for (const side of [0, Math.PI]) {
    const medal = new THREE.Group();
    const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.44, 0.2, 72), [gold, portrait, gold]);
    boss.rotation.x = Math.PI / 2;
    boss.position.z = R - 0.085;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.41, 0.035, 16, 96), gold);
    rim.position.z = R + 0.015;
    medal.add(boss, rim);
    // Undo the ball's tilt so the portrait stays upright on either side.
    medal.rotation.set(0, side, side ? tilt : -tilt, "YXZ");
    ball.add(medal);
  }

  ball.rotation.z = tilt;
  ball.position.y = y + R - 0.07;
  root.add(ball);

  const height = ball.position.y + R + 0.35;

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(5.6, 5.6),
    new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.002;

  return { root, shadow, height, plates };
}

// ---------------------------------------------------------------------------
// Mount
// ---------------------------------------------------------------------------

export function mountTrophy(stage, { name, champions, portrait, reduceMotion = false, onFaceChange = () => {}, onSelect = () => {} }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  stage.append(renderer.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  const key = new THREE.DirectionalLight(0xfff1d6, 2.2);
  key.position.set(3, 6, 5);
  const rim = new THREE.DirectionalLight(0x9fb4ff, 1.1);
  rim.position.set(-5, 3, -4);
  scene.add(key, rim);

  const { root, shadow, height, plates } = buildTrophy({ name, champions, portrait });
  scene.add(root, shadow);

  const camera = new THREE.PerspectiveCamera(27, 1, 0.1, 100);
  const target = new THREE.Vector3(0, height / 2 - 0.05, 0);

  let running = false;
  let dragging = false;
  let velocity = 0;
  // Start with the newest champion's plate facing the viewer.
  const home = 0; // the side with the newest champions
  let angle = home;
  let pitch = 0;
  let goal = null; // angle being eased toward, or null
  let intro = reduceMotion ? 1 : 0;
  let introStart = 0;
  let face = -1;
  let visible = true;

  function resize() {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Pull back until the trophy fits both ways.
    const vFov = THREE.MathUtils.degToRad(camera.fov);
    const fitH = (height * 1.3) / (2 * Math.tan(vFov / 2));
    const fitW = 4.6 / (2 * Math.tan(vFov / 2) * camera.aspect);
    const dist = Math.max(fitH, fitW);
    camera.position.set(0, target.y + dist * 0.2, dist);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    kick();
  }

  function reportFace() {
    const f = ((Math.round(-angle / STEP) % FACES) + FACES) % FACES;
    if (f !== face) {
      face = f;
      onFaceChange(f);
    }
  }

  function frame(now) {
    let moving = false;

    if (intro < 1) {
      introStart ||= now;
      intro = Math.min((now - introStart) / 1700, 1);
      const e = 1 - Math.pow(1 - intro, 4);
      angle = home + (1 - e) * -2.6;
      root.scale.setScalar(0.86 + 0.14 * e);
      root.position.y = (1 - e) * -0.35;
      moving = true;
    } else if (!dragging) {
      if (goal != null) {
        const d = goal - angle;
        angle += d * 0.14;
        if (Math.abs(d) < 0.0008) {
          angle = goal;
          goal = null;
        } else moving = true;
      } else if (Math.abs(velocity) > 0.0012) {
        angle += velocity;
        velocity *= 0.94;
        moving = true;
      } else if (velocity !== 0) {
        // Settle with a plate facing the viewer.
        velocity = 0;
        goal = Math.round(angle / STEP) * STEP;
        moving = true;
      }
      if (Math.abs(pitch) > 0.001) {
        pitch *= 0.88;
        moving = true;
      } else pitch = 0;
    } else moving = true;

    root.rotation.set(pitch, angle, 0);
    reportFace();
    renderer.render(scene, camera);
    running = moving && visible;
    if (running) requestAnimationFrame(frame);
  }

  function kick() {
    if (running || !visible) return;
    running = true;
    requestAnimationFrame(frame);
  }

  // Drag: horizontal turns it, vertical tips it slightly. Vertical swipes on
  // touch still scroll the page (touch-action: pan-y on the stage).
  const el = renderer.domElement;
  let lastX = 0;
  let lastY = 0;
  let lastT = 0;
  let downX = 0;
  let downY = 0;
  let downT = 0;

  // The engraved plate under the pointer, if it is the nearest thing there.
  const ray = new THREE.Raycaster();
  function plateAt(ev) {
    const r = el.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), camera);
    const hit = ray.intersectObject(root, true)[0];
    return hit && plates.includes(hit.object) ? hit.object.userData.index : null;
  }
  el.addEventListener("pointerdown", (ev) => {
    if (intro < 1) intro = 1;
    root.scale.setScalar(1);
    root.position.y = 0;
    dragging = true;
    goal = null;
    velocity = 0;
    lastX = downX = ev.clientX;
    lastY = downY = ev.clientY;
    lastT = downT = ev.timeStamp;
    el.setPointerCapture(ev.pointerId);
    stage.classList.add("dragging", "touched");
    kick();
  });
  // The plate under the mouse lights up and lifts off the base.
  let lit = null;
  function light(index) {
    const plate = index == null ? null : plates.find((p) => p.userData.index === index) || null;
    if (plate === lit) return;
    for (const [p, on] of [[lit, false], [plate, true]]) {
      if (!p) continue;
      p.material.emissiveIntensity = on ? 0.5 : 0;
      p.scale.setScalar(on ? 1.06 : 1);
    }
    lit = plate;
    stage.classList.toggle("on-plate", !!plate);
    kick();
  }
  el.addEventListener("pointerleave", () => light(null));
  el.addEventListener("pointermove", (ev) => {
    if (!dragging) {
      if (ev.pointerType === "mouse") light(plateAt(ev));
      return;
    }
    light(null);
    const dx = ev.clientX - lastX;
    const dy = ev.clientY - lastY;
    const dt = Math.max(ev.timeStamp - lastT, 1);
    const turn = (dx / stage.clientWidth) * Math.PI * 1.5;
    angle += turn;
    velocity = (turn / dt) * 16;
    if (ev.pointerType === "mouse") pitch = THREE.MathUtils.clamp(pitch + dy * 0.003, -0.18, 0.28);
    lastX = ev.clientX;
    lastY = ev.clientY;
    lastT = ev.timeStamp;
  });
  const release = (ev) => {
    if (!dragging) return;
    dragging = false;
    stage.classList.remove("dragging");
    // A press that barely moved is a click: open the plate under it.
    const still = Math.hypot(ev.clientX - downX, ev.clientY - downY) < 7 && ev.timeStamp - downT < 600;
    if (ev.type === "pointerup" && still) {
      const index = plateAt(ev);
      velocity = 0;
      goal = Math.round(angle / STEP) * STEP;
      kick();
      if (index != null) onSelect(index);
      return;
    }
    if (reduceMotion) {
      velocity = 0;
      angle = Math.round(angle / STEP) * STEP;
    } else if (Math.abs(velocity) <= 0.0012) velocity = 0.0013 * Math.sign(velocity || 1);
    kick();
  };
  el.addEventListener("pointerup", release);
  el.addEventListener("pointercancel", release);

  new ResizeObserver(resize).observe(stage);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) kick();
  }).observe(stage);
  resize();

  return {
    // Turn by whole plates: +1 brings the next (older) champion to the front.
    step(by) {
      if (intro < 1) intro = 1;
      root.scale.setScalar(1);
      root.position.y = 0;
      velocity = 0;
      const from = goal ?? Math.round(angle / STEP) * STEP;
      goal = from - by * STEP;
      if (reduceMotion) {
        angle = goal;
        goal = null;
      }
      stage.classList.add("touched");
      kick();
    },
  };
}
