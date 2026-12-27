// Persistent Winter Overlay — Snow, Growing Snowbank, Gara (3-ball builder) & Click-to-Smash Snowmen
(function initWinterShow() {
  if (document.getElementById("winter-canvas")) return;

  const canvas = document.createElement("canvas");
  canvas.id = "winter-canvas";
  canvas.className = "winter-canvas";
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  const garaLeftImg = new Image();
  garaLeftImg.src = "assets/gara.png";
  const garaRightImg = new Image();
  garaRightImg.src = "assets/gara-right.png";

  let W = window.innerWidth;
  let H = 148;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  function resize() {
    W = window.innerWidth;
    H = 148;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener("resize", resize);

  // Accumulated snow mounds from smashed snowmen
  const mounds = []; // { x, h, w }

  // Snowbank surface height at x
  function groundY(x) {
    const base = H - 10;
    const wave =
      Math.sin(x * 0.0085) * 4.2 +
      Math.cos(x * 0.021 + 1.1) * 2.2 +
      Math.sin(x * 0.004) * 2.8;
    let pile = 0;
    for (const m of mounds) {
      const dx = (x - m.x) / m.w;
      if (Math.abs(dx) < 2.2) {
        pile += m.h * Math.exp(-dx * dx * 1.6);
      }
    }
    return base + wave - Math.min(46, pile);
  }

  // Gentle falling snow particles
  const flakes = [];
  for (let i = 0; i < 58; i++) {
    flakes.push({
      x: Math.random() * W,
      y: Math.random() * H,
      r: 0.9 + Math.random() * 2.1,
      vy: 14 + Math.random() * 26,
      vx: -8 + Math.random() * 16,
      wobble: Math.random() * Math.PI * 2,
      alpha: 0.25 + Math.random() * 0.65
    });
  }

  // Puff, debris & sparkle particles
  const puffs = [];
  function spawnPuff(x, y, count = 6, speed = 32, sizeBoost = 0) {
    for (let i = 0; i < count; i++) {
      const ang = -Math.PI * Math.random();
      const sp = 10 + Math.random() * speed;
      puffs.push({
        x,
        y,
        vx: Math.cos(ang) * sp * (Math.random() > 0.5 ? 1 : -1) * 0.9,
        vy: Math.sin(ang) * sp - 12,
        r: 1.8 + Math.random() * 2.8 + sizeBoost,
        life: 0,
        maxLife: 0.5 + Math.random() * 0.45
      });
    }
  }

  const debris = [];
  function spawnSmashDebris(x, gy, scarfColor) {
    // Snow chunks flying outward
    for (let i = 0; i < 22; i++) {
      const ang = -Math.PI * (0.1 + Math.random() * 0.8);
      const sp = 55 + Math.random() * 110;
      debris.push({
        x: x + (Math.random() - 0.5) * 20,
        y: gy - 12 - Math.random() * 44,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - 20,
        r: 2.5 + Math.random() * 5.2,
        color: i < 3 ? scarfColor : (i === 3 ? "#f97316" : "#f4f8fc"),
        life: 0,
        maxLife: 0.75 + Math.random() * 0.55
      });
    }
    spawnPuff(x, gy - 26, 14, 58, 2.2);
  }

  const sparkles = [];
  function spawnSparkle(x, y, count = 7) {
    for (let i = 0; i < count; i++) {
      sparkles.push({
        x: x + (Math.random() - 0.5) * 28,
        y: y + (Math.random() - 0.5) * 22,
        vy: -14 - Math.random() * 20,
        size: 2 + Math.random() * 2.6,
        life: 0,
        maxLife: 0.65 + Math.random() * 0.45
      });
    }
  }

  const snowmen = [];
  const SCARF_COLORS = ["#1bd96a", "#e5484d", "#3b82f6", "#f59e0b", "#a855f7"];

  // Click anywhere on a snowman to smash it & grow the snowbank!
  window.addEventListener("click", (e) => {
    const topY = window.innerHeight - H;
    const localY = e.clientY - topY;
    if (localY < 0 || localY > H) return;
    const cx = e.clientX;
    for (let i = snowmen.length - 1; i >= 0; i--) {
      const s = snowmen[i];
      if (s.melting) continue;
      const gy = groundY(s.x);
      if (Math.abs(cx - s.x) <= 26 && localY >= gy - 70 && localY <= gy + 8) {
        spawnSmashDebris(s.x, gy, s.scarf);
        mounds.push({ x: s.x, h: 9 + Math.random() * 5, w: 36 + Math.random() * 14 });
        if (mounds.length > 24) mounds.shift();
        if (gara.activeMan === s) gara.activeMan = null;
        snowmen.splice(i, 1);
        break;
      }
    }
  });

  function pickSpot() {
    const minX = 115;
    const maxX = Math.max(minX + 120, W - 75);
    for (let attempt = 0; attempt < 22; attempt++) {
      const cx = minX + Math.random() * (maxX - minX);
      if (snowmen.every((s) => Math.abs(s.x - cx) > 125)) return cx;
    }
    return minX + Math.random() * (maxX - minX);
  }

  // Ball rolling plan: 1 = bottom (big), 2 = middle (medium), 3 = head (small)
  const BALL_SPECS = [
    { stage: 1, startR: 4.5, endR: 15, dist: 125 },
    { stage: 2, startR: 3.8, endR: 11, dist: 100 },
    { stage: 3, startR: 3.0, endR: 8.5, dist: 82 }
  ];

  const gara = {
    x: -40,
    facing: 1,
    phase: "walk_to_start",
    ballIndex: 0,
    timer: 0,
    bob: 0,
    tilt: 0,
    scaleY: 1,
    ballR: 0,
    ballX: 0,
    ballRot: 0,
    startX: 160,
    targetX: 400,
    activeMan: null
  };

  function setupBallTrip(ballIdx) {
    const spec = BALL_SPECS[ballIdx];
    const side = gara.targetX > W * 0.5 ? -1 : 1;
    const altSide = ballIdx === 1 ? -side : side;
    let start = gara.targetX + altSide * spec.dist;
    if (start < 92) start = gara.targetX + spec.dist;
    if (start > W - 55) start = gara.targetX - spec.dist;
    gara.startX = Math.max(92, Math.min(W - 55, start));
    gara.ballIndex = ballIdx;
    gara.facing = gara.startX >= gara.x ? 1 : -1;
    gara.phase = "walk_to_start";
    gara.timer = 0;
  }

  function beginNewSnowman() {
    const target = pickSpot();
    if (snowmen.length >= 3) {
      const oldest = snowmen.find((s) => !s.melting);
      if (oldest) oldest.melting = true;
    }
    gara.targetX = target;
    gara.activeMan = null;
    setupBallTrip(0);
  }

  beginNewSnowman();

  function drawSnowbank() {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 18) {
      ctx.lineTo(x, groundY(x) - 1.5);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fillStyle = "rgba(180, 210, 240, 0.16)";
    ctx.fill();

    const grad = ctx.createLinearGradient(0, H - 36, 0, H);
    grad.addColorStop(0, "#f5f9fd");
    grad.addColorStop(0.55, "#e2ecf5");
    grad.addColorStop(1, "#cbd8e6");
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 16) {
      ctx.lineTo(x, groundY(x));
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.fillStyle = "rgba(140, 165, 195, 0.22)";
    for (let x = 14; x < W; x += 38) {
      const gy = groundY(x);
      ctx.beginPath();
      ctx.arc(x, gy + 5 + Math.sin(x * 0.3) * 2, 1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawSnowball(x, y, r, rot = 0) {
    if (r <= 0.5) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = "rgba(110, 135, 165, 0.25)";
    ctx.beginPath();
    ctx.ellipse(0, r * 0.88, r * 0.9, r * 0.25, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.rotate(rot);
    const g = ctx.createRadialGradient(-r * 0.32, -r * 0.32, r * 0.1, 0, 0, r);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.7, "#eef4fa");
    g.addColorStop(1, "#c8d7e6");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawSnowman(s, t) {
    ctx.save();
    const gy = groundY(s.x) + 1;
    const meltScale = s.meltProg != null ? Math.max(0.01, 1 - s.meltProg) : 1;
    ctx.translate(s.x, gy);
    ctx.scale(1, meltScale);
    if (s.meltProg > 0) ctx.globalAlpha = Math.max(0, 1 - s.meltProg);

    // Shadow
    ctx.fillStyle = "rgba(100, 125, 155, 0.24)";
    ctx.beginPath();
    ctx.ellipse(0, 0, 18, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();

    if (s.stage >= 1) {
      drawSnowball(0, -14, 15 * s.bottomPop, 0);
    }
    if (s.stage >= 2) {
      drawSnowball(0, -34, 11 * s.midPop, 0);
      if (s.midPop > 0.6) {
        ctx.strokeStyle = "#5c3d24";
        ctx.lineWidth = 2.1;
        ctx.lineCap = "round";
        const wave = s.stage >= 5 ? Math.sin(t * 5 + s.x) * 0.18 : 0;
        ctx.save();
        ctx.translate(-9, -35);
        ctx.rotate(-0.45 + wave);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-14, -7);
        ctx.moveTo(-10, -5);
        ctx.lineTo(-13, -11);
        ctx.stroke();
        ctx.restore();
        ctx.save();
        ctx.translate(9, -35);
        ctx.rotate(0.45 - wave);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(14, -7);
        ctx.moveTo(10, -5);
        ctx.lineTo(13, -11);
        ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = "#1d222b";
      [-39, -34, -29].forEach((by) => {
        ctx.beginPath();
        ctx.arc(0, by, 1.5, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    if (s.stage >= 3) {
      drawSnowball(0, -50, 8.5 * s.headPop, 0);
      if (s.headPop > 0.6) {
        // Happy eyes
        ctx.fillStyle = "#181c24";
        ctx.beginPath();
        ctx.arc(-3, -52.5, 1.4, 0, Math.PI * 2);
        ctx.arc(3, -52.5, 1.4, 0, Math.PI * 2);
        ctx.fill();
        // Cute tiny eye shine
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(-2.5, -53, 0.45, 0, Math.PI * 2);
        ctx.arc(3.5, -53, 0.45, 0, Math.PI * 2);
        ctx.fill();
        // Proper HAPPY curved smile (U-shape)
        ctx.strokeStyle = "#181c24";
        ctx.lineWidth = 1.4;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(0, -49.2, 3.3, 0.18 * Math.PI, 0.82 * Math.PI);
        ctx.stroke();
        // Carrot nose
        ctx.fillStyle = "#f97316";
        ctx.beginPath();
        ctx.moveTo(0, -50.8);
        ctx.lineTo(8.5, -49.2);
        ctx.lineTo(0, -48.2);
        ctx.closePath();
        ctx.fill();
      }
    }
    if (s.stage >= 4) {
      ctx.fillStyle = s.scarf;
      ctx.beginPath();
      ctx.roundRect(-8.5, -44, 17, 4.2, 2);
      ctx.fill();
      const sway = Math.sin(t * 3.8 + s.x) * 2.5;
      ctx.beginPath();
      ctx.moveTo(3, -41);
      ctx.quadraticCurveTo(6 + sway * 0.5, -35, 5 + sway, -30);
      ctx.lineTo(9 + sway, -30);
      ctx.quadraticCurveTo(9 + sway * 0.5, -35, 7, -41);
      ctx.closePath();
      ctx.fill();

      const hy = -57 - s.hatDrop;
      ctx.save();
      ctx.translate(0, hy);
      ctx.rotate(Math.sin(s.hatDrop * 0.2) * 0.12);
      ctx.fillStyle = s.scarf;
      ctx.beginPath();
      ctx.arc(0, 0, 8, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#f4f7fb";
      ctx.beginPath();
      ctx.roundRect(-9, -2.5, 18, 4.2, 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(0, -9.5, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  function drawGara() {
    const gy = groundY(gara.x) + 1;
    const size = 38;
    ctx.save();
    ctx.fillStyle = "rgba(100, 125, 155, 0.26)";
    ctx.beginPath();
    ctx.ellipse(gara.x, gy + 1, 12, 3.2, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(gara.x, gy - gara.bob);
    ctx.scale(1, gara.scaleY);
    ctx.rotate(gara.tilt);

    const sprite = gara.facing >= 0 ? garaRightImg : garaLeftImg;
    if (sprite.complete && sprite.naturalWidth > 0) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sprite, -size / 2, -size + 3, size, size);
    } else {
      ctx.fillStyle = "#1bd96a";
      ctx.fillRect(-10, -28, 20, 28);
    }
    ctx.restore();
  }

  let lastTs = performance.now();
  function tick(ts) {
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    const t = ts / 1000;

    ctx.clearRect(0, 0, W, H);

    // Snowflakes
    for (const f of flakes) {
      f.wobble += dt * 1.4;
      f.y += f.vy * dt;
      f.x += (f.vx + Math.sin(f.wobble) * 10) * dt;
      if (f.y > groundY(f.x) + 2) {
        f.y = -6 - Math.random() * 16;
        f.x = Math.random() * W;
      }
      if (f.x < -10) f.x = W + 6;
      if (f.x > W + 10) f.x = -6;
    }

    // Puffs
    for (let i = puffs.length - 1; i >= 0; i--) {
      const p = puffs[i];
      p.life += dt;
      if (p.life >= p.maxLife) { puffs.splice(i, 1); continue; }
      p.vy += 65 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    // Smash debris
    for (let i = debris.length - 1; i >= 0; i--) {
      const d = debris[i];
      d.life += dt;
      if (d.life >= d.maxLife) { debris.splice(i, 1); continue; }
      d.vy += 240 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
    }

    // Sparkles
    for (let i = sparkles.length - 1; i >= 0; i--) {
      const sp = sparkles[i];
      sp.life += dt;
      if (sp.life >= sp.maxLife) { sparkles.splice(i, 1); continue; }
      sp.y += sp.vy * dt;
    }

    // Snowmen pop/melt
    for (let i = snowmen.length - 1; i >= 0; i--) {
      const s = snowmen[i];
      if (s.stage >= 1 && s.bottomPop < 1) s.bottomPop = Math.min(1, s.bottomPop + dt * 4.5);
      if (s.stage >= 2 && s.midPop < 1) s.midPop = Math.min(1, s.midPop + dt * 4.5);
      if (s.stage >= 3 && s.headPop < 1) s.headPop = Math.min(1, s.headPop + dt * 4.5);
      if (s.stage >= 4 && s.hatDrop > 0) {
        s.hatDrop = Math.max(0, s.hatDrop - dt * 95);
        if (s.hatDrop === 0 && !s.hatLanded) {
          s.hatLanded = true;
          spawnSparkle(s.x, groundY(s.x) - 62, 8);
        }
      }
      if (s.melting) {
        s.meltProg = (s.meltProg || 0) + dt * 0.9;
        if (s.meltProg >= 1) snowmen.splice(i, 1);
      }
    }

    // Gara 3-snowball state machine
    gara.timer += dt;
    if (gara.phase === "walk_to_start") {
      const dx = gara.startX - gara.x;
      const step = 68 * dt;
      gara.facing = dx >= 0 ? 1 : -1;
      if (Math.abs(dx) <= step) {
        const spec = BALL_SPECS[gara.ballIndex];
        gara.x = gara.startX;
        gara.phase = "roll_ball";
        gara.ballR = spec.startR;
        gara.ballX = gara.x + (gara.targetX >= gara.x ? 16 : -16);
        gara.ballRot = 0;
        gara.timer = 0;
        gara.bob = 0;
        gara.tilt = 0;
      } else {
        gara.x += Math.sign(dx) * step;
        gara.bob = Math.abs(Math.sin(t * 11)) * 4.5;
        gara.tilt = Math.sin(t * 11) * 0.08;
      }
    } else if (gara.phase === "roll_ball") {
      const spec = BALL_SPECS[gara.ballIndex];
      const dir = gara.targetX >= gara.startX ? 1 : -1;
      gara.facing = dir;
      const step = 46 * dt;
      const totalDist = Math.max(40, Math.abs(gara.targetX - gara.startX));
      const prog = Math.min(1, 1 - Math.abs(gara.targetX - gara.ballX) / totalDist);
      gara.ballR = spec.startR + prog * (spec.endR - spec.startR);
      gara.ballX += dir * step;
      gara.x = gara.ballX - dir * (gara.ballR + 12);
      gara.ballRot += dir * step / Math.max(4, gara.ballR);
      gara.bob = Math.abs(Math.sin(t * 9.5)) * 3;
      gara.tilt = dir * 0.14;
      if (Math.random() < dt * 9) {
        spawnPuff(gara.ballX - dir * gara.ballR * 0.4, groundY(gara.ballX) - 2, 1, 18);
      }
      if (Math.abs(gara.targetX - gara.ballX) <= step) {
        gara.ballR = 0;
        gara.tilt = 0;
        if (gara.ballIndex === 0) {
          const man = {
            x: gara.targetX,
            stage: 1,
            bottomPop: 0.25,
            midPop: 0,
            headPop: 0,
            hatDrop: 46,
            hatLanded: false,
            scarf: SCARF_COLORS[Math.floor(Math.random() * SCARF_COLORS.length)],
            melting: false,
            meltProg: 0
          };
          snowmen.push(man);
          gara.activeMan = man;
          spawnPuff(man.x, groundY(man.x) - 12, 8, 30);
          setupBallTrip(1);
        } else if (gara.ballIndex === 1) {
          if (gara.activeMan) {
            gara.activeMan.stage = 2;
            gara.activeMan.midPop = 0.25;
            spawnPuff(gara.targetX, groundY(gara.targetX) - 34, 8, 28);
          } else {
            beginNewSnowman();
            return requestAnimationFrame(tick);
          }
          setupBallTrip(2);
        } else {
          if (gara.activeMan) {
            gara.activeMan.stage = 3;
            gara.activeMan.headPop = 0.25;
            spawnPuff(gara.targetX, groundY(gara.targetX) - 50, 8, 28);
            gara.phase = "dress";
            gara.timer = 0;
          } else {
            beginNewSnowman();
          }
        }
      }
    } else if (gara.phase === "dress") {
      gara.bob = Math.abs(Math.sin(t * 9)) * 4;
      if (gara.timer >= 0.65) {
        if (gara.activeMan) gara.activeMan.stage = 4;
        gara.phase = "celebrate";
        gara.timer = 0;
      }
    } else if (gara.phase === "celebrate") {
      gara.bob = Math.abs(Math.sin(gara.timer * 7.5)) * 12;
      gara.tilt = Math.sin(gara.timer * 7.5) * 0.1;
      if (gara.timer >= 2.1) {
        if (gara.activeMan) gara.activeMan.stage = 5;
        gara.phase = "idle_watch";
        gara.timer = 0;
        gara.bob = 0;
        gara.tilt = 0;
      }
    } else if (gara.phase === "idle_watch") {
      if (gara.timer >= 2.8) {
        beginNewSnowman();
      }
    }

    drawSnowbank();
    for (const s of snowmen) drawSnowman(s, t);
    for (const f of flakes) {
      ctx.fillStyle = `rgba(244, 249, 255, ${f.alpha})`;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    if (gara.phase === "roll_ball" && gara.ballR > 0) {
      drawSnowball(gara.ballX, groundY(gara.ballX) - gara.ballR + 2, gara.ballR, gara.ballRot);
    }
    drawGara();

    for (const p of puffs) {
      const a = Math.max(0, 1 - p.life / p.maxLife);
      ctx.fillStyle = `rgba(240, 247, 255, ${a * 0.85})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * a, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const d of debris) {
      const a = Math.max(0, 1 - d.life / d.maxLife);
      ctx.globalAlpha = a;
      ctx.fillStyle = d.color;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    for (const sp of sparkles) {
      const a = Math.max(0, 1 - sp.life / sp.maxLife);
      ctx.save();
      ctx.translate(sp.x, sp.y);
      ctx.fillStyle = `rgba(255, 250, 205, ${a})`;
      const s = sp.size * a;
      ctx.beginPath();
      ctx.moveTo(0, -s * 1.4);
      ctx.lineTo(s * 0.45, -s * 0.45);
      ctx.lineTo(s * 1.4, 0);
      ctx.lineTo(s * 0.45, s * 0.45);
      ctx.lineTo(0, s * 1.4);
      ctx.lineTo(-s * 0.45, s * 0.45);
      ctx.lineTo(-s * 1.4, 0);
      ctx.lineTo(-s * 0.45, -s * 0.45);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
})();
