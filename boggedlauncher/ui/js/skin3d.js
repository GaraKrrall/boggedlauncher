export function createDefaultSkinDataUrl() {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d");

  const fill = (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };

  // Head
  fill(8, 0, 8, 8, "#3e2a1f");
  fill(16, 0, 8, 8, "#b78865");
  fill(0, 8, 8, 8, "#c59674");
  fill(8, 8, 8, 8, "#c99a78");
  fill(16, 8, 8, 8, "#c59674");
  fill(24, 8, 8, 8, "#3e2a1f");
  fill(0, 8, 8, 3, "#3e2a1f");
  fill(8, 8, 8, 2, "#3e2a1f");
  fill(8, 10, 1, 1, "#3e2a1f");
  fill(15, 10, 1, 1, "#3e2a1f");
  fill(16, 8, 8, 3, "#3e2a1f");
  fill(9, 12, 2, 1, "#ffffff");
  fill(10, 12, 1, 1, "#494697");
  fill(13, 12, 2, 1, "#ffffff");
  fill(13, 12, 1, 1, "#494697");
  fill(11, 13, 2, 1, "#a77656");
  fill(10, 14, 4, 1, "#6f4431");
  fill(10, 15, 1, 1, "#6f4431");
  fill(13, 15, 1, 1, "#6f4431");

  // Torso
  fill(16, 16, 24, 16, "#16a6a8");
  fill(20, 20, 8, 12, "#19b5b8");
  fill(22, 20, 4, 1, "#c99a78");

  // Arms
  fill(40, 16, 16, 16, "#c99a78");
  fill(40, 16, 16, 8, "#16a6a8");
  fill(32, 48, 16, 16, "#c99a78");
  fill(32, 48, 16, 8, "#16a6a8");

  // Legs
  fill(0, 16, 16, 16, "#3a3899");
  fill(0, 29, 16, 3, "#585858");
  fill(16, 48, 16, 16, "#3a3899");
  fill(16, 61, 16, 3, "#585858");

  return c.toDataURL("image/png");
}

export function createBoggedCapeDataUrl() {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 32;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#101626";
  ctx.fillRect(0, 0, 22, 17);
  ctx.fillStyle = "#6c5ce7";
  ctx.fillRect(1, 1, 10, 16);
  ctx.fillStyle = "#14182b";
  ctx.fillRect(2, 2, 8, 14);
  ctx.fillStyle = "#8b7cf7";
  ctx.fillRect(3, 4, 6, 4);
  ctx.fillRect(3, 9, 6, 4);
  ctx.fillStyle = "#14182b";
  ctx.fillRect(4, 5, 4, 1);
  ctx.fillRect(3, 8, 6, 1);
  ctx.fillStyle = "#6c5ce7";
  ctx.fillRect(12, 1, 10, 16);
  return c.toDataURL("image/png");
}

function normalizeSkinImageToCanvas(img) {
  const w = img.naturalWidth || img.width || 64;
  const h = img.naturalHeight || img.height || 64;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d");
  ctx.imageSmoothingEnabled = false;

  if (w === 64 && h === 32) {
    ctx.drawImage(img, 0, 0, 64, 32, 0, 0, 64, 32);
    const copyFlipped = (sx, sy, sw, sh, dx, dy) => {
      ctx.save();
      ctx.translate(dx + sw, dy);
      ctx.scale(-1, 1);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      ctx.restore();
    };
    copyFlipped(4, 16, 4, 4, 20, 48);
    copyFlipped(8, 16, 4, 4, 24, 48);
    copyFlipped(0, 20, 4, 12, 24, 52);
    copyFlipped(4, 20, 4, 12, 20, 52);
    copyFlipped(8, 20, 4, 12, 16, 52);
    copyFlipped(12, 20, 4, 12, 28, 52);
    copyFlipped(44, 16, 4, 4, 36, 48);
    copyFlipped(48, 16, 4, 4, 40, 48);
    copyFlipped(40, 20, 4, 12, 40, 52);
    copyFlipped(44, 20, 4, 12, 36, 52);
    copyFlipped(48, 20, 4, 12, 32, 52);
    copyFlipped(52, 20, 4, 12, 44, 52);
    return c;
  }

  ctx.drawImage(img, 0, 0, w, h, 0, 0, 64, 64);
  return c;
}

const VS_SRC = `
attribute vec3 aPos;
attribute vec2 aUv;
attribute vec3 aNormal;
uniform mat4 uProj;
uniform mat4 uView;
uniform mat4 uModel;
varying vec2 vUv;
varying vec3 vNormal;
void main() {
  vUv = aUv;
  vNormal = mat3(uModel) * aNormal;
  gl_Position = uProj * uView * uModel * vec4(aPos, 1.0);
}
`;

const FS_SRC = `
precision mediump float;
uniform sampler2D uTex;
uniform float uAlphaCutoff;
uniform float uOpaque;
varying vec2 vUv;
varying vec3 vNormal;
void main() {
  vec4 c = texture2D(uTex, vUv);
  if (uOpaque < 0.5 && c.a < uAlphaCutoff) discard;
  vec3 n = normalize(vNormal);
  vec3 keyLight = normalize(vec3(0.32, 0.72, 0.68));
  vec3 fillLight = normalize(vec3(-0.45, 0.25, -0.55));
  float diff = max(dot(n, keyLight), 0.0);
  float fill = max(dot(n, fillLight), 0.0) * 0.14;
  float light = 0.78 + diff * 0.22 + fill;
  float alpha = uOpaque > 0.5 ? 1.0 : c.a;
  gl_FragColor = vec4(min(c.rgb * light, vec3(1.0)), alpha);
}
`;

function mat4Identity() {
  return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
}

function mat4Mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r] * b[c * 4] +
        a[4 + r] * b[c * 4 + 1] +
        a[8 + r] * b[c * 4 + 2] +
        a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function mat4Perspective(fovy, aspect, near, far) {
  const f = 1.0 / Math.tan(fovy / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0
  ]);
}

function mat4Translate(x, y, z) {
  const m = mat4Identity();
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}

function mat4RotX(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]);
}

function mat4RotY(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1]);
}

// Builds a box with strict counter-clockwise (CCW) outward face winding and exact Minecraft UV layout.
function buildBoxGeometry(w, h, d, u, v, tw, th, inflate = 0) {
  const x0 = -w / 2 - inflate, x1 = w / 2 + inflate;
  const y0 = -h / 2 - inflate, y1 = h / 2 + inflate;
  const z0 = -d / 2 - inflate, z1 = d / 2 + inflate;
  const eps = 0.0005;
  // Returns [TL, BL, BR, TR] matching CCW quad vertex order.
  const uvQuad = (px, py, pw, ph) => [
    [(px + eps) / tw, (py + eps) / th],
    [(px + eps) / tw, (py + ph - eps) / th],
    [(px + pw - eps) / tw, (py + ph - eps) / th],
    [(px + pw - eps) / tw, (py + eps) / th]
  ];
  const botRaw = uvQuad(u + d + w, v, w, d);
  // Flip V on bottom face so front edge aligns with +Z.
  const botT = [botRaw[1], botRaw[0], botRaw[3], botRaw[2]];

  const faces = [
    // Front (+Z)
    { n: [0, 0, 1],  p: [[x0, y1, z1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1]], t: uvQuad(u + d, v + d, w, h) },
    // Back (-Z)
    { n: [0, 0, -1], p: [[x1, y1, z0], [x1, y0, z0], [x0, y0, z0], [x0, y1, z0]], t: uvQuad(u + d + w + d, v + d, w, h) },
    // Left (+X)
    { n: [1, 0, 0],  p: [[x1, y1, z1], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0]], t: uvQuad(u + d + w, v + d, d, h) },
    // Right (-X)
    { n: [-1, 0, 0], p: [[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], t: uvQuad(u, v + d, d, h) },
    // Top (+Y)
    { n: [0, 1, 0],  p: [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], t: uvQuad(u + d, v, w, d) },
    // Bottom (-Y)
    { n: [0, -1, 0], p: [[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]], t: botT }
  ];

  const pos = [], tex = [], nrm = [];
  for (const f of faces) {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      pos.push(...f.p[i]);
      tex.push(...f.t[i]);
      nrm.push(...f.n);
    }
  }
  return {
    pos: new Float32Array(pos),
    uv: new Float32Array(tex),
    nrm: new Float32Array(nrm),
    count: pos.length / 3
  };
}

export class SkinViewer3D {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.gl = canvas.getContext("webgl", { alpha: true, antialias: true, preserveDrawingBuffer: Boolean(opts.preserveDrawingBuffer) });
    this.yaw = opts.yaw ?? -0.35;
    this.targetYaw = this.yaw;
    this.pitch = opts.pitch ?? 0.08;
    this.targetPitch = this.pitch;
    this.zoom = opts.zoom ?? 78;
    this.targetZoom = this.zoom;
    this.walk = opts.walk ?? true;
    this.outer = opts.outer ?? true;
    this.slim = Boolean(opts.slim);
    this.showCape = opts.showCape ?? false;
    this.interactive = opts.interactive ?? true;
    this.animate = opts.animate ?? true;
    this.dragging = false;
    this.lastX = 0;
    this.lastY = 0;
    this.raf = 0;
    this.time = 0;
    this.disposed = false;
    this.meshes = null;
    this.skinTex = null;
    this.capeTex = null;
    this.skinReqId = 0;
    this.capeReqId = 0;
    this.shaders = [];
    this.prog = null;

    if (!this.gl) return;
    this.initGl();
    if (this.interactive) this.bindEvents();
    this.rebuildMeshes();
    if (this.animate) {
      this.setSkin(createDefaultSkinDataUrl());
      this.startLoop();
    }
  }

  initGl() {
    const gl = this.gl;
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, VS_SRC);
    gl.compileShader(vs);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, FS_SRC);
    gl.compileShader(fs);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.useProgram(prog);
    this.shaders = [vs, fs];
    this.prog = prog;
    this.aPos = gl.getAttribLocation(prog, "aPos");
    this.aUv = gl.getAttribLocation(prog, "aUv");
    this.aNormal = gl.getAttribLocation(prog, "aNormal");
    this.uProj = gl.getUniformLocation(prog, "uProj");
    this.uView = gl.getUniformLocation(prog, "uView");
    this.uModel = gl.getUniformLocation(prog, "uModel");
    this.uTex = gl.getUniformLocation(prog, "uTex");
    this.uAlphaCutoff = gl.getUniformLocation(prog, "uAlphaCutoff");
    this.uOpaque = gl.getUniformLocation(prog, "uOpaque");
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }

  createEmptyTexture() {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  uploadTextureFromElement(el, kind) {
    const gl = this.gl;
    if (!gl || this.disposed) return;
    const isSkin = kind === "skin";
    const tex = (isSkin ? this.skinTex : this.capeTex) || this.createEmptyTexture();
    if (isSkin) this.skinTex = tex;
    else this.capeTex = tex;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el);
  }

  uploadTextureAsync(src, kind) {
    const gl = this.gl;
    if (!gl || this.disposed) return Promise.resolve(false);
    const isSkin = kind === "skin";
    const reqId = isSkin ? ++this.skinReqId : ++this.capeReqId;
    if (isSkin && !this.skinTex) this.skinTex = this.createEmptyTexture();
    if (!isSkin && !this.capeTex) this.capeTex = this.createEmptyTexture();

    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (this.disposed || reqId !== (isSkin ? this.skinReqId : this.capeReqId)) {
          resolve(false);
          return;
        }
        const source = isSkin ? normalizeSkinImageToCanvas(img) : img;
        this.uploadTextureFromElement(source, kind);
        resolve(true);
      };
      img.onerror = () => resolve(false);
      img.src = src;
    });
  }

  setSkin(dataUrl) {
    if (!this.gl || this.disposed) return Promise.resolve(false);
    return this.uploadTextureAsync(dataUrl || createDefaultSkinDataUrl(), "skin");
  }

  setCape(dataUrl) {
    if (!this.gl || this.disposed) return Promise.resolve(false);
    this.showCape = Boolean(dataUrl);
    if (dataUrl) {
      return this.uploadTextureAsync(dataUrl, "cape");
    }
    return Promise.resolve(true);
  }

  setSlim(slim) {
    if (this.slim === slim) return;
    this.slim = slim;
    this.rebuildMeshes();
  }

  flipView() {
    this.targetYaw = this.targetYaw > 1.2 ? -0.35 : Math.PI - 0.35;
  }

  resetView() {
    this.targetYaw = -0.35;
    this.targetPitch = 0.08;
    this.targetZoom = 78;
  }

  uploadMesh(geo) {
    const gl = this.gl;
    const pb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.bufferData(gl.ARRAY_BUFFER, geo.pos, gl.STATIC_DRAW);
    const ub = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ub);
    gl.bufferData(gl.ARRAY_BUFFER, geo.uv, gl.STATIC_DRAW);
    const nb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, nb);
    gl.bufferData(gl.ARRAY_BUFFER, geo.nrm, gl.STATIC_DRAW);
    return { pb, ub, nb, count: geo.count };
  }

  deleteMeshes() {
    const gl = this.gl;
    if (!gl || !this.meshes) return;
    Object.values(this.meshes).forEach((m) => {
      gl.deleteBuffer(m.pb);
      gl.deleteBuffer(m.ub);
      gl.deleteBuffer(m.nb);
    });
    this.meshes = null;
  }

  rebuildMeshes() {
    if (!this.gl || this.disposed) return;
    this.deleteMeshes();
    const aw = this.slim ? 3 : 4;
    this.meshes = {
      head: this.uploadMesh(buildBoxGeometry(8, 8, 8, 0, 0, 64, 64, 0)),
      hat: this.uploadMesh(buildBoxGeometry(8, 8, 8, 32, 0, 64, 64, 0.5)),
      body: this.uploadMesh(buildBoxGeometry(8, 12, 4, 16, 16, 64, 64, 0)),
      jacket: this.uploadMesh(buildBoxGeometry(8, 12, 4, 16, 32, 64, 64, 0.25)),
      rArm: this.uploadMesh(buildBoxGeometry(aw, 12, 4, 40, 16, 64, 64, 0)),
      rSleeve: this.uploadMesh(buildBoxGeometry(aw, 12, 4, 40, 32, 64, 64, 0.25)),
      lArm: this.uploadMesh(buildBoxGeometry(aw, 12, 4, 32, 48, 64, 64, 0)),
      lSleeve: this.uploadMesh(buildBoxGeometry(aw, 12, 4, 48, 48, 64, 64, 0.25)),
      rLeg: this.uploadMesh(buildBoxGeometry(4, 12, 4, 0, 16, 64, 64, 0)),
      rPant: this.uploadMesh(buildBoxGeometry(4, 12, 4, 0, 32, 64, 64, 0.25)),
      lLeg: this.uploadMesh(buildBoxGeometry(4, 12, 4, 16, 48, 64, 64, 0)),
      lPant: this.uploadMesh(buildBoxGeometry(4, 12, 4, 0, 48, 64, 64, 0.25)),
      cape: this.uploadMesh(buildBoxGeometry(10, 16, 1, 0, 0, 64, 32, 0))
    };
  }

  drawPart(mesh, model, tex) {
    const gl = this.gl;
    if (!mesh || !tex) return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniformMatrix4fv(this.uModel, false, model);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.pb);
    gl.enableVertexAttribArray(this.aPos);
    gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.ub);
    gl.enableVertexAttribArray(this.aUv);
    gl.vertexAttribPointer(this.aUv, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.nb);
    gl.enableVertexAttribArray(this.aNormal);
    gl.vertexAttribPointer(this.aNormal, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
  }

  bindEvents() {
    this.onDown = (e) => {
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      try { this.canvas.setPointerCapture(e.pointerId); } catch {}
    };
    this.onMove = (e) => {
      if (!this.dragging) return;
      this.targetYaw += (e.clientX - this.lastX) * 0.012;
      this.targetPitch = Math.max(-0.95, Math.min(0.95, this.targetPitch + (e.clientY - this.lastY) * 0.01));
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    };
    this.onUp = () => { this.dragging = false; };
    this.onWheel = (e) => {
      e.preventDefault();
      this.targetZoom = Math.max(48, Math.min(120, this.targetZoom + e.deltaY * 0.05));
    };
    this.onDblClick = () => this.resetView();
    this.onContextLost = (e) => {
      e.preventDefault();
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
    };

    this.canvas.addEventListener("pointerdown", this.onDown);
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    window.addEventListener("pointercancel", this.onUp);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    this.canvas.addEventListener("dblclick", this.onDblClick);
    this.canvas.addEventListener("webglcontextlost", this.onContextLost);
  }

  render() {
    const gl = this.gl;
    if (!gl || this.disposed || !this.meshes) return;
    if (this.animate) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      this.yaw += (this.targetYaw - this.yaw) * 0.16;
      this.pitch += (this.targetPitch - this.pitch) * 0.16;
      this.zoom += (this.targetZoom - this.zoom) * 0.16;
    }

    const w = this.canvas.width;
    const h = this.canvas.height;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const proj = mat4Perspective(0.5, w / h, 0.1, 300);
    const view = mat4Mul(
      mat4Translate(0, 0, -this.zoom),
      mat4Mul(mat4RotX(this.pitch), mat4RotY(this.yaw))
    );
    gl.uniformMatrix4fv(this.uProj, false, proj);
    gl.uniformMatrix4fv(this.uView, false, view);
    gl.uniform1i(this.uTex, 0);

    const t = this.animate ? (this.walk ? this.time * 2.2 : this.time * 0.65) : 0;
    const swing = this.animate ? (this.walk ? Math.sin(t) * 0.42 : Math.sin(t) * 0.03) : 0.0;
    const armOff = this.slim ? 5.5 : 6.0;

    const headM = mat4Mul(mat4Translate(0, 12, 0), mat4RotY(this.animate ? Math.sin(this.time * 0.7) * 0.06 : 0));
    const bodyM = mat4Translate(0, 2, 0);
    const rArmM = mat4Mul(mat4Translate(-armOff, 8, 0), mat4Mul(mat4RotX(swing), mat4Translate(0, -6, 0)));
    const lArmM = mat4Mul(mat4Translate(armOff, 8, 0), mat4Mul(mat4RotX(-swing), mat4Translate(0, -6, 0)));
    const rLegM = mat4Mul(mat4Translate(-2, -4, 0), mat4Mul(mat4RotX(-swing * 0.85), mat4Translate(0, -6, 0)));
    const lLegM = mat4Mul(mat4Translate(2, -4, 0), mat4Mul(mat4RotX(swing * 0.85), mat4Translate(0, -6, 0)));

    // Pass 1: Solid inner body parts (CCW front faces, opaque - never discard inner pixels).
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);
    gl.depthMask(true);
    gl.uniform1f(this.uOpaque, 1.0);
    gl.uniform1f(this.uAlphaCutoff, 0.0);

    this.drawPart(this.meshes.head, headM, this.skinTex);
    this.drawPart(this.meshes.body, bodyM, this.skinTex);
    this.drawPart(this.meshes.rArm, rArmM, this.skinTex);
    this.drawPart(this.meshes.lArm, lArmM, this.skinTex);
    this.drawPart(this.meshes.rLeg, rLegM, this.skinTex);
    this.drawPart(this.meshes.lLeg, lLegM, this.skinTex);

    if (this.showCape && this.capeTex) {
      const capeSwing = this.walk ? 0.2 + Math.abs(Math.sin(t)) * 0.14 : 0.14 + Math.sin(this.time) * 0.025;
      const capeM = mat4Mul(
        mat4Translate(0, 8, -2.25),
        mat4Mul(
          mat4RotX(capeSwing),
          mat4Mul(mat4Translate(0, -8, -0.5), mat4RotY(Math.PI))
        )
      );
      this.drawPart(this.meshes.cape, capeM, this.capeTex);
    }

    // Pass 2: Outer overlay layers (double-sided so inner faces of hats/sleeves show properly).
    if (this.outer) {
      gl.disable(gl.CULL_FACE);
      gl.uniform1f(this.uOpaque, 0.0);
      gl.uniform1f(this.uAlphaCutoff, 0.1);
      this.drawPart(this.meshes.hat, headM, this.skinTex);
      this.drawPart(this.meshes.jacket, bodyM, this.skinTex);
      this.drawPart(this.meshes.rSleeve, rArmM, this.skinTex);
      this.drawPart(this.meshes.lSleeve, lArmM, this.skinTex);
      this.drawPart(this.meshes.rPant, rLegM, this.skinTex);
      this.drawPart(this.meshes.lPant, lLegM, this.skinTex);
    }
  }

  startLoop() {
    let last = performance.now();
    const tick = (now) => {
      if (this.disposed) return;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      this.time += dt;
      last = now;
      this.render();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  dispose() {
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;

    if (this.onDown) this.canvas.removeEventListener("pointerdown", this.onDown);
    if (this.onMove) window.removeEventListener("pointermove", this.onMove);
    if (this.onUp) {
      window.removeEventListener("pointerup", this.onUp);
      window.removeEventListener("pointercancel", this.onUp);
    }
    if (this.onWheel) this.canvas.removeEventListener("wheel", this.onWheel);
    if (this.onDblClick) this.canvas.removeEventListener("dblclick", this.onDblClick);
    if (this.onContextLost) this.canvas.removeEventListener("webglcontextlost", this.onContextLost);

    const gl = this.gl;
    if (gl) {
      this.deleteMeshes();
      if (this.skinTex) gl.deleteTexture(this.skinTex);
      if (this.capeTex) gl.deleteTexture(this.capeTex);
      this.shaders.forEach((s) => gl.deleteShader(s));
      if (this.prog) gl.deleteProgram(this.prog);
    }
    this.skinTex = null;
    this.capeTex = null;
    this.prog = null;
    this.shaders = [];
  }
}

let thumbRenderer = null;
let thumbQueue = Promise.resolve();
const thumbCache = new Map();

function getThumbRenderer() {
  if (thumbRenderer && !thumbRenderer.disposed) return thumbRenderer;
  const c = document.createElement("canvas");
  c.width = 200;
  c.height = 260;
  thumbRenderer = new SkinViewer3D(c, {
    interactive: false,
    animate: false,
    preserveDrawingBuffer: true,
    yaw: -0.35,
    pitch: 0.06,
    zoom: 76,
    walk: false,
    outer: true,
    showCape: false
  });
  return thumbRenderer;
}

export function renderSkinPreview3D(skinDataUrl, slim = false) {
  const key = `${slim ? "s" : "c"}:${skinDataUrl.slice(0, 80)}:${skinDataUrl.length}`;
  if (thumbCache.has(key)) return Promise.resolve(thumbCache.get(key));

  const task = thumbQueue.then(async () => {
    if (thumbCache.has(key)) return thumbCache.get(key);
    const r = getThumbRenderer();
    if (!r.gl) return skinDataUrl;
    r.setSlim(Boolean(slim));
    const ok = await r.setSkin(skinDataUrl);
    if (!ok) return skinDataUrl;
    r.render();
    const out = r.canvas.toDataURL("image/png");
    if (thumbCache.size > 120) {
      const firstKey = thumbCache.keys().next().value;
      thumbCache.delete(firstKey);
    }
    thumbCache.set(key, out);
    return out;
  });
  thumbQueue = task.catch(() => {});
  return task;
}
