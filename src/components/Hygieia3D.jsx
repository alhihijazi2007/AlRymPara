import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

// Procedural 512x512 creamy veined white alabaster marble textures
function createAlabasterTextures() {
  const S = 512;
  const colC = document.createElement('canvas');
  colC.width = S;
  colC.height = S;
  const ctx = colC.getContext('2d');

  // Warm luminous alabaster base
  ctx.fillStyle = '#f6f3ec';
  ctx.fillRect(0, 0, S, S);

  // Soft translucent mineral clouds
  let seed = 4211;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 42; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = 45 + rand() * 110;
    const g = ctx.createRadialGradient(x, y, 4, x, y, r);
    const shade = rand() < 0.5 ? 'rgba(218, 210, 194, 0.22)' : 'rgba(232, 236, 228, 0.24)';
    g.addColorStop(0, shade);
    g.addColorStop(1, 'rgba(246, 243, 236, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  }

  // Delicate organic marble mineral veins
  for (let v = 0; v < 18; v++) {
    ctx.beginPath();
    let vx = rand() * S;
    let vy = rand() * S;
    ctx.moveTo(vx, vy);
    for (let s = 0; s < 10; s++) {
      vx += (rand() - 0.35) * 90;
      vy += (rand() - 0.45) * 75;
      ctx.lineTo(vx, vy);
    }
    ctx.strokeStyle = v % 3 === 0 ? 'rgba(186, 174, 152, 0.16)' : 'rgba(165, 172, 160, 0.12)';
    ctx.lineWidth = 1.2 + rand() * 2.4;
    ctx.stroke();
  }

  const map = new THREE.CanvasTexture(colC);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  return map;
}

// Procedural 512x512 realistic overlapping emerald jade reptile scales (Color + Bump + Roughness)
function createReptileTextures() {
  const S = 512;
  const colC = document.createElement('canvas');
  const bmpC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  colC.width = bmpC.width = rghC.width = S;
  colC.height = bmpC.height = rghC.height = S;

  const cCtx = colC.getContext('2d');
  const bCtx = bmpC.getContext('2d');
  const rCtx = rghC.getContext('2d');

  // Deep forest emerald crevices between scales
  cCtx.fillStyle = '#0c4321';
  cCtx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#181818';
  bCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#b0b0b0';
  rCtx.fillRect(0, 0, S, S);

  const cols = 14;
  const rows = 20;
  const cw = S / cols;
  const rh = S / rows;

  for (let r = -1; r <= rows + 1; r++) {
    for (let col = -1; col <= cols + 1; col++) {
      const ox = (r % 2 === 0 ? 0 : cw * 0.5) + col * cw;
      const oy = r * rh;
      const cx = ox + cw * 0.5;
      const cy = oy + rh * 0.5;

      // Subtle lighter pale-jade ventral belly band along u in [0.68..0.88]
      const uFrac = ((cx % S) + S) % S / S;
      const belly = Math.exp(-Math.pow((uFrac - 0.78) / 0.11, 2));

      function traceHexScale(ctx) {
        ctx.beginPath();
        ctx.moveTo(cx, oy + rh * 0.04);
        ctx.quadraticCurveTo(ox + cw * 0.96, oy + rh * 0.34, ox + cw * 0.92, oy + rh * 0.68);
        ctx.quadraticCurveTo(cx, oy + rh * 1.06, ox + cw * 0.08, oy + rh * 0.68);
        ctx.quadraticCurveTo(ox + cw * 0.04, oy + rh * 0.34, cx, oy + rh * 0.04);
        ctx.closePath();
      }

      // 1) Color gradient per scale: rich translucent jade emerald (#33B864) with darker base & luminous rim
      const cg = cCtx.createRadialGradient(cx, cy - rh * 0.14, cw * 0.05, cx, cy, cw * 0.64);
      if (belly > 0.45) {
        cg.addColorStop(0, '#9ef0bb');
        cg.addColorStop(0.55, '#59cf84');
        cg.addColorStop(1, '#1c6d3b');
      } else {
        cg.addColorStop(0, '#62e08e');
        cg.addColorStop(0.42, '#33B864');
        cg.addColorStop(0.82, '#1b7a3f');
        cg.addColorStop(1, '#0d4421');
      }
      traceHexScale(cCtx);
      cCtx.fillStyle = cg;
      cCtx.fill();

      // 2) Bump dome per scale for genuine 3D light-catching reptile texture
      const bg = bCtx.createRadialGradient(cx, cy - rh * 0.08, cw * 0.04, cx, cy, cw * 0.62);
      bg.addColorStop(0, '#ffffff');
      bg.addColorStop(0.65, '#a8a8a8');
      bg.addColorStop(1, '#1a1a1a');
      traceHexScale(bCtx);
      bCtx.fillStyle = bg;
      bCtx.fill();

      // 3) Glossy jade center / matte crease roughness map
      const rg = rCtx.createRadialGradient(cx, cy, cw * 0.04, cx, cy, cw * 0.60);
      rg.addColorStop(0, '#323232');
      rg.addColorStop(0.7, '#646464');
      rg.addColorStop(1, '#c8c8c8');
      traceHexScale(rCtx);
      rCtx.fillStyle = rg;
      rCtx.fill();
    }
  }

  const wrapTex = (cv, isColor) => {
    const tex = new THREE.CanvasTexture(cv);
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 26);
    tex.anisotropy = 8;
    return tex;
  };

  return {
    map: wrapTex(colC, true),
    bumpMap: wrapTex(bmpC, false),
    roughnessMap: wrapTex(rghC, false)
  };
}

export default function Hygieia3D({ progressRef, pointerRef }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;

    const camera = new THREE.PerspectiveCamera(32, 0.75, 0.1, 100);
    camera.position.set(0.12, 0.06, 9.6);
    camera.lookAt(0.05, -0.08, 0);

    // Pure Bright Swiss Studio Softbox Lighting
    const hemi = new THREE.HemisphereLight(0xffffff, 0xd8eadf, 1.15);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfffdf7, 2.15);
    keyLight.position.set(-4.8, 6.4, 6.8);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 22;
    keyLight.shadow.camera.left = -4;
    keyLight.shadow.camera.right = 4;
    keyLight.shadow.camera.top = 4;
    keyLight.shadow.camera.bottom = -4;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.radius = 4;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xf5fbf7, 0.72);
    fillLight.position.set(5.2, 2.0, 5.5);
    scene.add(fillLight);

    const emeraldRim = new THREE.DirectionalLight(0x9bf5bc, 0.85);
    emeraldRim.position.set(4.2, 3.6, -5.0);
    scene.add(emeraldRim);

    // Soft studio shadow catcher beneath the fixed pedestal
    const floorShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 12),
      new THREE.ShadowMaterial({ color: 0x163824, opacity: 0.14 })
    );
    floorShadow.rotation.x = -Math.PI / 2;
    floorShadow.position.y = -2.66;
    floorShadow.receiveShadow = true;
    scene.add(floorShadow);

    /* =========================================================================
       1. THE FIXED MARBLE & BRUSHED-GOLD BOWL OF HYGIEIA CHALICE (sebte mahala!)
    ========================================================================= */
    const chaliceGroup = new THREE.Group();
    scene.add(chaliceGroup);

    const marbleMap = createAlabasterTextures();
    const marbleMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: marbleMap,
      roughness: 0.24,
      metalness: 0.02,
      clearcoat: 0.65,
      clearcoatRoughness: 0.22,
      sheen: 0.2,
      sheenColor: new THREE.Color(0xf8f6ef),
      envMapIntensity: 0.68,
      side: THREE.DoubleSide
    });

    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xd8b86a,
      metalness: 0.90,
      roughness: 0.22,
      envMapIntensity: 1.25
    });

    // Sculpted classical hollow alabaster chalice profile matching hygieia-serpent.jpg
    const chalicePts = [
      new THREE.Vector2(0.001, -2.65),
      new THREE.Vector2(0.92, -2.65),
      new THREE.Vector2(0.94, -2.56),
      new THREE.Vector2(0.84, -2.47),
      new THREE.Vector2(0.70, -2.38),
      new THREE.Vector2(0.46, -2.26),
      new THREE.Vector2(0.28, -2.14),
      new THREE.Vector2(0.24, -2.02),
      new THREE.Vector2(0.18, -1.86),
      new THREE.Vector2(0.155, -0.95),
      new THREE.Vector2(0.165, 0.16),
      new THREE.Vector2(0.28, 0.34),
      new THREE.Vector2(0.58, 0.46),
      new THREE.Vector2(0.96, 0.64),
      new THREE.Vector2(1.28, 0.88),
      new THREE.Vector2(1.44, 1.12),
      new THREE.Vector2(1.48, 1.28),
      new THREE.Vector2(1.43, 1.31),
      new THREE.Vector2(1.36, 1.26),
      new THREE.Vector2(1.16, 0.96),
      new THREE.Vector2(0.76, 0.68),
      new THREE.Vector2(0.24, 0.56),
      new THREE.Vector2(0.001, 0.54)
    ];
    const chaliceGeo = new THREE.LatheGeometry(chalicePts, 96);
    chaliceGeo.computeVertexNormals();
    const chaliceMesh = new THREE.Mesh(chaliceGeo, marbleMat);
    chaliceMesh.castShadow = true;
    chaliceMesh.receiveShadow = true;
    chaliceGroup.add(chaliceMesh);

    // Fine brushed 18k gold moldings on rim, neck & stepped pedestal base
    const addGoldRing = (r, tube, y) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 20, 96), goldMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = y;
      ring.castShadow = true;
      chaliceGroup.add(ring);
    };
    addGoldRing(1.455, 0.028, 1.295);
    addGoldRing(0.26, 0.022, 0.30);
    addGoldRing(0.255, 0.022, -2.06);
    addGoldRing(0.84, 0.018, -2.47);
    addGoldRing(0.93, 0.018, -2.59);

    /* =========================================================================
       2. REALISTIC 3D SCALED EMERALD SERPENT COILING BOTTOM -> TOP ON SCROLL
    ========================================================================= */
    const serpentTextures = createReptileTextures();
    const serpentMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: serpentTextures.map,
      bumpMap: serpentTextures.bumpMap,
      bumpScale: 0.052,
      roughnessMap: serpentTextures.roughnessMap,
      roughness: 0.92,
      metalness: 0.06,
      clearcoat: 0.92,
      clearcoatRoughness: 0.15,
      sheen: 0.28,
      sheenRoughness: 0.45,
      sheenColor: new THREE.Color(0x95f5b8),
      envMapIntensity: 0.95
    });

    // Exact 3D helical spline hugging the fixed chalice cleanly (zero clipping!)
    const serpentCtrl = [
      new THREE.Vector3(-0.22, -2.52,  0.58), // tapered tail resting on carved pedestal
      new THREE.Vector3( 0.46, -2.24, -0.34), // sweeps behind lower pedestal collar
      new THREE.Vector3(-0.44, -1.82,  0.34), // lower-left front coil
      new THREE.Vector3( 0.46, -1.38, -0.34), // lower-right back coil behind stem
      new THREE.Vector3(-0.48, -0.88,  0.38), // mid-left front coil casting shadow onto marble
      new THREE.Vector3( 0.50, -0.40, -0.34), // mid-right back coil behind stem
      new THREE.Vector3(-0.56,  0.08,  0.40), // upper-left front coil
      new THREE.Vector3( 0.60,  0.38,  0.76), // sweeps diagonally under right bowl
      new THREE.Vector3( 1.38,  0.80,  0.70), // hugs outer marble bowl wall
      new THREE.Vector3( 1.66,  1.28,  0.22), // clears brushed gold right rim cleanly
      new THREE.Vector3( 1.28,  2.00,  0.16), // graceful arched emerald neck above rim
      new THREE.Vector3( 0.54,  2.36,  0.26), // high crown arch apex
      new THREE.Vector3(-0.14,  1.84,  0.40)  // sculpted head gazing into the alabaster chalice
    ];
    const serpentCurve = new THREE.CatmullRomCurve3(serpentCtrl, false, 'centripetal', 0.5);

    const RINGS = 160;
    const RADIAL = 18;
    const vertCount = (RINGS + 1) * (RADIAL + 1);
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices = [];

    for (let i = 0; i <= RINGS; i++) {
      for (let j = 0; j <= RADIAL; j++) {
        const idx = i * (RADIAL + 1) + j;
        uvs[idx * 2] = j / RADIAL;
        uvs[idx * 2 + 1] = i / RINGS;
      }
    }
    for (let i = 0; i < RINGS; i++) {
      for (let j = 0; j < RADIAL; j++) {
        const a = i * (RADIAL + 1) + j;
        const b = (i + 1) * (RADIAL + 1) + j;
        const c = (i + 1) * (RADIAL + 1) + (j + 1);
        const d = i * (RADIAL + 1) + (j + 1);
        indices.push(a, d, b, b, d, c);
      }
    }

    const serpentGeo = new THREE.BufferGeometry();
    serpentGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    serpentGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    serpentGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    serpentGeo.setIndex(indices);

    const serpentMesh = new THREE.Mesh(serpentGeo, serpentMat);
    serpentMesh.castShadow = true;
    serpentMesh.receiveShadow = true;
    serpentMesh.frustumCulled = false;
    scene.add(serpentMesh);

    /* --- Anatomical Sculpted 3D Emerald Viper Head (with realistic emerald eyes + vertical slit pupils!) --- */
    const headGroup = new THREE.Group();

    // Sculpted elongated diamond viper skull (seamless smooth geometry)
    const skullGeo = new THREE.SphereGeometry(0.18, 32, 24);
    const sp = skullGeo.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      let x = sp.getX(i);
      let y = sp.getY(i);
      let z = sp.getZ(i);
      // Taper snout forward (+z), broaden jaw cheeks slightly behind center, flatten vertically
      const snoutFactor = z > 0 ? 1 - 0.52 * (z / 0.18) : 1 + 0.16 * (-z / 0.18);
      x *= snoutFactor * 0.98;
      y *= (z > 0 ? 0.62 - 0.16 * (z / 0.18) : 0.68);
      z *= 1.62;
      // Subtle supraocular brow ridge
      if (y > 0.03 && Math.abs(x) > 0.05 && z > -0.02 && z < 0.16) {
        y += 0.018;
      }
      sp.setXYZ(i, x, y, z);
    }
    skullGeo.computeVertexNormals();
    const skullMesh = new THREE.Mesh(skullGeo, serpentMat);
    skullMesh.position.z = 0.13;
    skullMesh.castShadow = true;
    skullMesh.receiveShadow = true;
    headGroup.add(skullMesh);

    // Lower jaw subtly tucked underneath
    const jawGeo = new THREE.SphereGeometry(0.125, 20, 14);
    jawGeo.scale(0.82, 0.36, 1.55);
    const jawMesh = new THREE.Mesh(jawGeo, serpentMat);
    jawMesh.position.set(0, -0.048, 0.12);
    headGroup.add(jawMesh);

    // Realistic glassy emerald-gold iris eyes + crisp vertical dark pupil + specular glint
    const irisMat = new THREE.MeshPhysicalMaterial({
      color: 0x7ef2a4,
      emissive: 0x154d2a,
      emissiveIntensity: 0.35,
      roughness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04
    });
    const pupilMat = new THREE.MeshBasicMaterial({ color: 0x061a0d });
    for (const side of [-1, 1]) {
      const eyeGroup = new THREE.Group();
      eyeGroup.position.set(side * 0.118, 0.026, 0.175);
      eyeGroup.rotation.y = side * 0.42;

      const eyeball = new THREE.Mesh(new THREE.SphereGeometry(0.034, 16, 14), irisMat);
      eyeGroup.add(eyeball);

      const pupil = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.024, 4, 8), pupilMat);
      pupil.position.z = 0.028;
      eyeGroup.add(pupil);

      headGroup.add(eyeGroup);
    }

    // Subtle delicate emerald forked tongue that gently appears as head crowns the bowl
    const tongueGroup = new THREE.Group();
    tongueGroup.position.set(0, -0.02, 0.39);
    const tongueMat = new THREE.MeshStandardMaterial({ color: 0x176e39, roughness: 0.3 });
    const tCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -0.03, 0.14),
      new THREE.Vector3(0, 0.025, 0.28),
      new THREE.Vector3(0, 0.0, 0.38)
    ]);
    tongueGroup.add(new THREE.Mesh(new THREE.TubeGeometry(tCurve, 14, 0.011, 6, false), tongueMat));
    const forkL = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0.37),
      new THREE.Vector3(0.045, 0.015, 0.46)
    ]);
    const forkR = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0.37),
      new THREE.Vector3(-0.045, -0.01, 0.46)
    ]);
    tongueGroup.add(new THREE.Mesh(new THREE.TubeGeometry(forkL, 6, 0.006, 6, false), tongueMat));
    tongueGroup.add(new THREE.Mesh(new THREE.TubeGeometry(forkR, 6, 0.006, 6, false), tongueMat));
    headGroup.add(tongueGroup);

    scene.add(headGroup);

    // Scratch vectors for twist-free Bishop parallel-transport frame
    const spinePts = Array.from({ length: RINGS + 1 }, () => new THREE.Vector3());
    const spineRad = new Float32Array(RINGS + 1);
    const vTmp = new THREE.Vector3();
    const vTan = new THREE.Vector3();
    const vNorm = new THREE.Vector3();
    const vBinorm = new THREE.Vector3();
    const vUp = new THREE.Vector3(0, 1, 0);
    const vSide = new THREE.Vector3(1, 0, 0);
    const vLook = new THREE.Vector3();

    function updateSerpent(p, timeSec) {
      // Serpent starts coiled low around the pedestal (22%) and smoothly coils all the way to the top (100%) as you scroll!
      const climb = smoothstep(0.0, 0.94, p);
      const revealMax = 0.22 + 0.78 * climb;

      // Subtle living breath + smooth rotational winding around the stem while climbing
      const breath = reducedMotion ? 0 : Math.sin(timeSec * 1.8) * 0.035;
      const stemSpin = (1 - smoothstep(0.0, 0.84, p)) * (-Math.PI * 1.5) + breath;

      for (let i = 0; i <= RINGS; i++) {
        const frac = i / RINGS;
        const s = frac * revealMax;
        serpentCurve.getPointAt(s, vTmp);

        // Gently spin lower/mid stem coils around Y axis while ascending, locking cleanly before the bowl flare
        const spinMask = Math.max(0, 1 - smoothstep(0.45, 0.64, s));
        const ang = stemSpin * spinMask;
        if (Math.abs(ang) > 1e-4) {
          const cs = Math.cos(ang);
          const sn = Math.sin(ang);
          const rx = vTmp.x * cs - vTmp.z * sn;
          const rz = vTmp.x * sn + vTmp.z * cs;
          vTmp.x = rx;
          vTmp.z = rz;
        }

        spinePts[i].copy(vTmp);

        // Realistic reptile taper: slender tail -> full muscular emerald body -> tapered neck into skull
        let rad;
        if (frac < 0.14) {
          rad = 0.014 + (frac / 0.14) * 0.105;
        } else if (frac < 0.88) {
          const u = (frac - 0.14) / 0.74;
          rad = 0.119 + 0.042 * Math.sin(u * Math.PI * 0.88);
        } else {
          const u = (frac - 0.88) / 0.12;
          rad = 0.132 * (1 - 0.20 * u);
        }
        spineRad[i] = rad;
      }

      // Update tubular mesh in-place with twist-free parallel transport
      for (let i = 0; i <= RINGS; i++) {
        const cur = spinePts[i];
        if (i === 0) {
          vTan.subVectors(spinePts[1], spinePts[0]).normalize();
          vNorm.crossVectors(vTan, Math.abs(vTan.y) > 0.9 ? vSide : vUp).normalize();
        } else {
          if (i === RINGS) {
            vTan.subVectors(spinePts[RINGS], spinePts[RINGS - 1]).normalize();
          } else {
            vTan.subVectors(spinePts[i + 1], spinePts[i - 1]).normalize();
          }
          vNorm.addScaledVector(vTan, -vNorm.dot(vTan));
          if (vNorm.lengthSq() < 1e-6) {
            vNorm.crossVectors(vTan, Math.abs(vTan.y) > 0.9 ? vSide : vUp);
          }
          vNorm.normalize();
        }
        vBinorm.crossVectors(vTan, vNorm).normalize();

        const rad = spineRad[i];
        for (let j = 0; j <= RADIAL; j++) {
          const phi = (j / RADIAL) * Math.PI * 2;
          const cs = Math.cos(phi);
          const sn = Math.sin(phi);

          const nx = vNorm.x * cs + vBinorm.x * sn;
          const ny = vNorm.y * cs + vBinorm.y * sn;
          const nz = vNorm.z * cs + vBinorm.z * sn;

          const idx = (i * (RADIAL + 1) + j) * 3;
          positions[idx]     = cur.x + nx * rad;
          positions[idx + 1] = cur.y + ny * rad;
          positions[idx + 2] = cur.z + nz * rad;

          normals[idx]     = nx;
          normals[idx + 1] = ny;
          normals[idx + 2] = nz;
        }
      }

      serpentGeo.attributes.position.needsUpdate = true;
      serpentGeo.attributes.normal.needsUpdate = true;

      // Seamlessly seat sculpted viper head on the advancing neck tip
      const tipPos = spinePts[RINGS];
      const prevPos = spinePts[RINGS - 2];
      headGroup.position.copy(tipPos);
      vLook.subVectors(tipPos, prevPos).normalize();
      headGroup.lookAt(tipPos.x + vLook.x, tipPos.y + vLook.y, tipPos.z + vLook.z);

      // Gentle forked tongue unfurl when the serpent crowns the alabaster chalice
      const tOut = smoothstep(0.70, 0.95, p);
      tongueGroup.scale.set(tOut, tOut, 0.01 + 0.99 * tOut);
      tongueGroup.rotation.y = reducedMotion ? 0 : Math.sin(timeSec * 4.2) * 0.12;
    }

    function resize() {
      const rect = canvas.parentElement.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // Keep the entire fixed chalice + arched crown comfortably framed at all aspect ratios
      const baseDist = camera.aspect < 0.72 ? 10.6 : 9.6;
      camera.position.z = baseDist;
      camera.updateProjectionMatrix();
    }
    resize();
    window.addEventListener('resize', resize);

    let smoothP = 0;
    let prevNow = performance.now();
    let rafId = 0;

    function animate(now) {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, Math.max(0.001, (now - prevNow) / 1000));
      prevNow = now;
      const t = now * 0.001;

      const targetP = progressRef.current || 0;
      smoothP += (targetP - smoothP) * (reducedMotion ? 1 : 1 - Math.exp(-8.5 * dt));

      // Fixed chalice NEVER translates; subtle micro-camera parallax gives rich 3D gemstone depth!
      const ptr = pointerRef.current || { x: 0, y: 0 };
      const px = reducedMotion ? 0 : ptr.x * 0.42;
      const py = reducedMotion ? 0 : -ptr.y * 0.22;
      camera.position.x += (0.12 + px - camera.position.x) * 0.06;
      camera.position.y += (0.06 + py - camera.position.y) * 0.06;
      camera.lookAt(0.05, -0.08, 0);

      updateSerpent(smoothP, t);
      renderer.render(scene, camera);
    }

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      envRT.dispose();
      pmrem.dispose();
      marbleMap.dispose();
      serpentTextures.map.dispose();
      serpentTextures.bumpMap.dispose();
      serpentTextures.roughnessMap.dispose();
      chaliceGeo.dispose();
      serpentGeo.dispose();
      renderer.dispose();
    };
  }, [progressRef, pointerRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Fixed alabaster marble Bowl of Hygieia chalice with realistic 3D emerald serpent coiling upward on scroll"
      className="w-full h-full block"
    />
  );
}
