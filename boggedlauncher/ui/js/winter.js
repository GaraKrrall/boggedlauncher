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

  // Micro winter easter eggs state
  const hearts = [];
  let blizzardTimer = 0;
  let auroraTimer = 0;
  let nextGoldenSnowman = false;
  let smashStreak = [];
  let logoClicks = [];
  let secretBuf = "";
  let shootingStar = null;
  let nextStarIn = 35 + Math.random() * 30;

  function spawnHearts(x, y, count = 5) {
    for (let i = 0; i < count; i++) {
      hearts.push({
        x: x + (Math.random() - 0.5) * 26,
        y: y - 16 - Math.random() * 14,
        vx: (Math.random() - 0.5) * 24,
        vy: -24 - Math.random() * 22,
        size: 3.2 + Math.random() * 2,
        life: 0,
        maxLife: 0.9 + Math.random() * 0.45
      });
    }
  }

  // Secret keyword "snow" (when not typing in a field) -> 6s blizzard burst
  window.addEventListener("keydown", (e) => {
    const tag = (e.target?.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable) return;
    if (e.key.length === 1 && /^[a-z]$/i.test(e.key)) {
      secretBuf = (secretBuf + e.key.toLowerCase()).slice(-6);
      if (secretBuf.endsWith("snow")) {
        blizzardTimer = 6.0;
        secretBuf = "";
        for (let i = 0; i < 48; i++) {
          flakes.push({
            x: Math.random() * W,
            y: -Math.random() * H,
            r: 1.2 + Math.random() * 2.4,
            vy: 42 + Math.random() * 48,
            vx: 45 + Math.random() * 55,
            wobble: Math.random() * Math.PI * 2,
            alpha: 0.4 + Math.random() * 0.55,
            temp: true
          });
        }
      }
    }
  });

  // Click snowmen to smash (3 fast smashes -> next snowman wears a golden crown),
  // click Gara for a happy hop + hearts, or click the titlebar logo 5x for Aurora Borealis.
  window.addEventListener("click", (e) => {
    if (e.target?.closest?.(".titlebar-logo")) {
      const now = Date.now();
      logoClicks = logoClicks.filter((ts) => now - ts < 2500);
      logoClicks.push(now);
      if (logoClicks.length >= 5) {
        auroraTimer = 10.0;
        logoClicks = [];
        spawnSparkle(W * 0.5, 42, 12);
      }
      return;
    }

    const topY = window.innerHeight - H;
    const localY = e.clientY - topY;
    if (localY < 0 || localY > H) return;
    const cx = e.clientX;

    // Click on Gara -> happy hop + hearts + sparkles
    const garaGy = groundY(gara.x);
    if (Math.abs(cx - gara.x) <= 22 && localY >= garaGy - 46 && localY <= garaGy + 6) {
      gara.hopTimer = 0.65;
      spawnHearts(gara.x, garaGy - 22, 6);
      spawnSparkle(gara.x, garaGy - 26, 7);
      return;
    }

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

        const now = Date.now();
        smashStreak = smashStreak.filter((ts) => now - ts < 8000);
        smashStreak.push(now);
        if (smashStreak.length >= 3) {
          nextGoldenSnowman = true;
          smashStreak = [];
          spawnSparkle(s.x, gy - 34, 14);
        }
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
    activeMan: null,
    hopTimer: 0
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
      if (s.golden) {
        // Secret golden crown
        ctx.fillStyle = "#fbbf24";
        ctx.beginPath();
        ctx.moveTo(-7.5, 1);
        ctx.lineTo(-8.5, -8.5);
        ctx.lineTo(-3.5, -4);
        ctx.lineTo(0, -10.5);
        ctx.lineTo(3.5, -4);
        ctx.lineTo(8.5, -8.5);
        ctx.lineTo(7.5, 1);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "#d97706";
        ctx.lineWidth = 0.9;
        ctx.stroke();
        ctx.fillStyle = "#ef4444";
        ctx.beginPath();
        ctx.arc(0, -3.5, 1.3, 0, Math.PI * 2);
        ctx.fill();
      } else {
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
      }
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

    // Easter egg timers
    if (blizzardTimer > 0) blizzardTimer = Math.max(0, blizzardTimer - dt);
    if (auroraTimer > 0) auroraTimer = Math.max(0, auroraTimer - dt);
    if (gara.hopTimer > 0) gara.hopTimer = Math.max(0, gara.hopTimer - dt);

    // Rare shooting winter star
    nextStarIn -= dt;
    if (!shootingStar && nextStarIn <= 0) {
      shootingStar = {
        x: W * (0.15 + Math.random() * 0.55),
        y: 12 + Math.random() * 28,
        vx: 220 + Math.random() * 90,
        vy: 38 + Math.random() * 22,
        life: 0,
        maxLife: 0.75
      };
      nextStarIn = 42 + Math.random() * 35;
    }
    if (shootingStar) {
      shootingStar.life += dt;
      shootingStar.x += shootingStar.vx * dt;
      shootingStar.y += shootingStar.vy * dt;
      if (shootingStar.life >= shootingStar.maxLife) shootingStar = null;
    }

    // Snowflakes
    const windBoost = blizzardTimer > 0 ? 55 : 0;
    for (let i = flakes.length - 1; i >= 0; i--) {
      const f = flakes[i];
      f.wobble += dt * (blizzardTimer > 0 ? 3.2 : 1.4);
      f.y += (f.vy + (blizzardTimer > 0 ? 28 : 0)) * dt;
      f.x += (f.vx + windBoost + Math.sin(f.wobble) * 10) * dt;
      if (f.y > groundY(f.x) + 2) {
        if (f.temp && blizzardTimer <= 0) {
          flakes.splice(i, 1);
          continue;
        }
        f.y = -6 - Math.random() * 16;
        f.x = Math.random() * W;
      }
      if (f.x < -10) f.x = W + 6;
      if (f.x > W + 10) f.x = -6;
    }

    // Floating hearts (from clicking Gara)
    for (let i = hearts.length - 1; i >= 0; i--) {
      const h = hearts[i];
      h.life += dt;
      if (h.life >= h.maxLife) { hearts.splice(i, 1); continue; }
      h.x += h.vx * dt;
      h.y += h.vy * dt;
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
          const isGolden = nextGoldenSnowman;
          nextGoldenSnowman = false;
          const man = {
            x: gara.targetX,
            stage: 1,
            bottomPop: 0.25,
            midPop: 0,
            headPop: 0,
            hatDrop: 46,
            hatLanded: false,
            golden: isGolden,
            scarf: isGolden ? "#f59e0b" : SCARF_COLORS[Math.floor(Math.random() * SCARF_COLORS.length)],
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

    if (gara.hopTimer > 0) {
      gara.bob = Math.abs(Math.sin(gara.hopTimer * Math.PI * 3.1)) * 16;
      gara.tilt = Math.sin(gara.hopTimer * Math.PI * 6.2) * 0.14;
    }

    // Aurora Borealis shimmer (easter egg)
    if (auroraTimer > 0) {
      const fade = Math.min(1, auroraTimer / 1.5, (10 - auroraTimer) / 0.8 + 0.1);
      ctx.save();
      ctx.globalAlpha = 0.24 * fade;
      const grad = ctx.createLinearGradient(0, 0, W, 0);
      grad.addColorStop(0, "rgba(56, 189, 248, 0)");
      grad.addColorStop(0.25, "rgba(52, 211, 153, 0.85)");
      grad.addColorStop(0.55, "rgba(129, 140, 248, 0.85)");
      grad.addColorStop(0.8, "rgba(192, 132, 252, 0.75)");
      grad.addColorStop(1, "rgba(56, 189, 248, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 28) {
        const y = 34 + Math.sin(x * 0.006 + t * 1.4) * 16 + Math.cos(x * 0.013 - t * 0.9) * 8;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Shooting star
    if (shootingStar) {
      const a = 1 - shootingStar.life / shootingStar.maxLife;
      ctx.save();
      ctx.strokeStyle = `rgba(255, 250, 220, ${a * 0.85})`;
      ctx.lineWidth = 1.6;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(shootingStar.x, shootingStar.y);
      ctx.lineTo(shootingStar.x - shootingStar.vx * 0.09, shootingStar.y - shootingStar.vy * 0.09);
      ctx.stroke();
      ctx.restore();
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

    for (const h of hearts) {
      const a = Math.max(0, 1 - h.life / h.maxLife);
      ctx.save();
      ctx.globalAlpha = a * 0.92;
      ctx.translate(h.x, h.y);
      ctx.fillStyle = "#fb7185";
      const s = h.size;
      ctx.beginPath();
      ctx.moveTo(0, s * 0.6);
      ctx.bezierCurveTo(-s * 1.4, -s * 0.5, -s * 0.7, -s * 1.6, 0, -s * 0.5);
      ctx.bezierCurveTo(s * 0.7, -s * 1.6, s * 1.4, -s * 0.5, 0, s * 0.6);
      ctx.fill();
      ctx.restore();
    }

    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
})();
