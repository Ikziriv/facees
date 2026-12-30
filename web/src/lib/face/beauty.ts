export interface BeautyParams {
  /** Edge-preserving bilateral skin smoothing (0..1). */
  smooth: number
  /** High-pass micro-texture retention (0.08 = silky Beauty, 0.45 = Natural/Handsome). */
  detailKeep?: number
  /** Freshness tone lift, redness calming & radiance (0..1). */
  fresh: number
  /** Undertone & sheen balance (-1 = cool matte Handsome, 0 = neutral, +1 = rosy dewy Beauty). */
  warmth?: number
  /** Jawline, cheekbone & brow structural micro-contrast via SkinMask B channel (0..1). */
  contour?: number
  /** Eyes, lips & brow unsharp crispness (0..1; defaults to fresh). */
  clarity?: number
  /** Subtle protective translucent glow on masked skin (0..1). */
  shield: number
  /** K-beauty high-key brightening: luminance lift + gentle desat on skin (0..1). */
  bright?: number
  /** Geometric V-line jaw & cheek narrowing toward face center (0..1). */
  vline?: number
  /** Face warp anchors (cx, browUvY, chinUvY) in shader UV space; from faceWarpFrame. */
  faceUv?: [number, number, number]
  /** Feature warp strengths: [eyeBig, noseSlim, cheekSlim, gloss] (0..1). */
  warp?: readonly [number, number, number, number]
  /** 11 warp/gloss/blush anchors as vec4s (cx, cy, radius, -); from warpAnchors(). */
  anchors?: Float32Array
  /** Makeup strengths: [blush, lipTint, aegyoSal, teethWhiten] (0..1). */
  makeup?: readonly [number, number, number, number]
  /** 16³ LUT atlas pixels (256×16 RGBA) + blend amount; null disables grading. */
  lut?: { pixels: Uint8Array; amount: number } | null
  /**
   * Whole-frame anime cel-shade (Anime Studio). All channels 0..1 except
   * `cel` (2..8 steps), `edge` (0.04..0.5 threshold) and `sat` (-1..1).
   * `faceKeep` blends the graded face back over the toon base; null disables.
   */
  toon?: {
    ink: number
    cel: number
    edge: number
    hatch: number
    sat: number
    faceKeep: number
  } | null
  /**
   * Whole-frame robot mech grade (Robot Studio). All channels 0..1 except
   * `tint` (-1 brass … +1 teal alloy) and `edge` (0.04..0.5 threshold).
   * Every pixel mechanizes together — null disables.
   */
  mech?: {
    seam: number
    plate: number
    scan: number
    glow: number
    tint: number
    edge: number
  } | null
  /** Anime scene index (0 = real background, 1..4 procedural backdrop). */
  scene?: number
  /** Subject rim-light ring around the person silhouette (0..1). */
  outline?: number
  /** Animation clock in seconds for procedural backdrops. */
  time?: number
  /** Mirror horizontally (true for selfie webcam, false for still samples). */
  mirror: boolean
  /** Before/After split position in [0..1]; <= 0 disables split compare. */
  split: number
}

const ZERO_WARP: readonly [number, number, number, number] = [0, 0, 0, 0]

const VERT_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_video;
uniform sampler2D u_mask;
uniform vec2 u_texel;
uniform float u_smooth;
uniform float u_detail;
uniform float u_fresh;
uniform float u_warmth;
uniform float u_contour;
uniform float u_clarity;
uniform float u_shield;
uniform float u_bright;
uniform float u_vline;
uniform vec3 u_face;
uniform vec4 u_anchor[11];
uniform vec4 u_warp;
uniform sampler2D u_lips;
uniform vec4 u_makeup;
uniform sampler2D u_lut;
uniform float u_lutAmt;
uniform vec4 u_toon;
uniform vec4 u_toonB;
uniform vec4 u_mech;
uniform vec4 u_mechB;
uniform sampler2D u_person;
uniform vec4 u_scene;
uniform float u_time;
uniform float u_mirror;
uniform float u_split;

float skinGate(vec3 c) {
  // Inclusive YCbCr skin chroma weight — prevents smoothing bangs/glasses
  // while remaining responsive across all skin tones & lighting temperatures.
  float cb = -0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b + 0.5;
  float cr =  0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b + 0.5;
  float wCb = smoothstep(0.24, 0.32, cb) * (1.0 - smoothstep(0.50, 0.58, cb));
  float wCr = smoothstep(0.49, 0.55, cr) * (1.0 - smoothstep(0.70, 0.78, cr));
  return mix(0.45, 1.0, wCb * wCr);
}

vec3 bilateralSmooth(vec2 uv, vec3 center, float strength) {
  float scale = (1.0 + 1.15 * strength);
  float invTwoSigmaR2 = 1.0 / (2.0 * pow(0.085 + 0.095 * strength, 2.0));

  vec3 acc = center * 1.4;
  float wSum = 1.4;

  // 12-tap dual-ring edge-preserving bilateral kernel
  const vec2 OFF[12] = vec2[12](
    vec2( 1.5,  1.5), vec2(-1.5,  1.5), vec2( 1.5, -1.5), vec2(-1.5, -1.5),
    vec2( 3.8,  0.0), vec2(-3.8,  0.0), vec2( 0.0,  3.8), vec2( 0.0, -3.8),
    vec2( 2.8,  2.8), vec2(-2.8,  2.8), vec2( 2.8, -2.8), vec2(-2.8, -2.8)
  );
  const float SPATIAL[12] = float[12](
    0.85, 0.85, 0.85, 0.85,
    0.55, 0.55, 0.55, 0.55,
    0.45, 0.45, 0.45, 0.45
  );

  for (int i = 0; i < 12; i++) {
    vec3 s = texture(u_video, uv + OFF[i] * u_texel * scale).rgb;
    vec3 d = s - center;
    float rangeW = exp(-dot(d, d) * invTwoSigmaR2);
    float w = SPATIAL[i] * rangeW;
    acc += s * w;
    wSum += w;
  }

  return acc / wSum;
}

float lumAt(vec2 uv) {
  return dot(texture(u_video, uv).rgb, vec3(0.299, 0.587, 0.114));
}

/** Sobel edge magnitude on raw source luma — shared by the toon & mech passes. */
float edgeMag(vec2 uv, vec2 te) {
  float gx =
      lumAt(uv + vec2( te.x, -te.y)) + 2.0 * lumAt(uv + vec2(te.x, 0.0)) + lumAt(uv + vec2( te.x, te.y))
    - lumAt(uv + vec2(-te.x, -te.y)) - 2.0 * lumAt(uv + vec2(-te.x, 0.0)) - lumAt(uv + vec2(-te.x, te.y));
  float gy =
      lumAt(uv + vec2(-te.x, te.y)) + 2.0 * lumAt(uv + vec2(0.0, te.y)) + lumAt(uv + vec2(te.x, te.y))
    - lumAt(uv + vec2(-te.x, -te.y)) - 2.0 * lumAt(uv + vec2(0.0, -te.y)) - lumAt(uv + vec2(te.x, -te.y));
  return sqrt(gx * gx + gy * gy);
}

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

/**
 * Procedural animated anime backdrops (u_scene.x indexes the branch).
 * Composited behind the segmented person so subject & room split cleanly.
 */
vec3 animeScene(float id, vec2 uv, float t) {
  if (id < 1.5) {
    // Sunset Field — dusk gradient, sun disc, drifting cloud bands, grass line
    vec3 sky = mix(
      vec3(0.98, 0.55, 0.28), vec3(0.45, 0.18, 0.45), smoothstep(0.15, 0.95, uv.y));
    sky = mix(sky, vec3(1.0, 0.85, 0.55), smoothstep(0.16, 0.14, distance(uv, vec2(0.72, 0.62))));
    float cl = sin(uv.x * 9.0 + t * 0.15 + sin(uv.y * 14.0) * 0.8);
    sky += vec3(1.0, 0.8, 0.7) * smoothstep(0.6, 0.95, cl)
      * smoothstep(0.35, 0.72, uv.y) * (1.0 - smoothstep(0.72, 0.95, uv.y)) * 0.25;
    return mix(sky, vec3(0.12, 0.10, 0.16), 1.0 - smoothstep(0.13, 0.16, uv.y));
  }
  if (id < 2.5) {
    // Neo City — night gradient, hashed skyline columns, lit windows, neon rim
    vec3 sky = mix(
      vec3(0.03, 0.04, 0.10), vec3(0.10, 0.06, 0.22), smoothstep(0.0, 0.9, uv.y));
    float col = floor(uv.x * 14.0);
    float bh = 0.18 + 0.24 * hash21(vec2(col, 3.7));
    float inB = (1.0 - smoothstep(bh, bh + 0.008, uv.y)) * step(0.12, uv.y);
    float win = step(0.74, hash21(vec2(floor(uv.x * 56.0), floor(uv.y * 96.0))));
    sky = mix(sky, vec3(0.05, 0.05, 0.12) + vec3(0.9, 0.65, 0.3) * win * 0.45, inB);
    sky += vec3(0.15, 0.75, 0.85) * exp(-abs(uv.y - bh - 0.02) * 26.0) * 0.3;
    return sky;
  }
  if (id < 3.5) {
    // Sakura Drift — cream-pink gradient with falling petals
    vec3 sky = mix(
      vec3(0.99, 0.90, 0.92), vec3(0.93, 0.73, 0.81), smoothstep(0.0, 1.0, uv.y));
    for (int i = 0; i < 8; i++) {
      float fi = float(i);
      vec2 p = vec2(
        fract(hash21(vec2(fi, 1.3)) + t * (0.015 + 0.03 * hash21(vec2(fi, 7.1)))),
        fract(hash21(vec2(fi, 9.7)) - t * (0.02 + 0.025 * hash21(vec2(fi, 4.2)))));
      float r = 0.012 + 0.02 * hash21(vec2(fi, 5.5));
      sky += vec3(1.0, 0.55, 0.65) * smoothstep(r, r * 0.4, distance(uv, p)) * 0.5;
    }
    return sky;
  }
  // Ink Wash — rice-paper gradient, sumi-e mountain ridges, drifting mist
  vec3 paper = mix(
    vec3(0.94, 0.92, 0.87), vec3(0.80, 0.78, 0.74), smoothstep(0.2, 1.0, uv.y));
  float r1 = 0.42 + 0.10 * sin(uv.x * 5.0) + 0.04 * sin(uv.x * 13.0 + 1.7);
  float r2 = 0.28 + 0.08 * sin(uv.x * 7.0 + 2.3) + 0.05 * sin(uv.x * 17.0);
  float mist = 0.5 + 0.5 * sin(uv.x * 3.0 + t * 0.1) * sin(uv.y * 20.0);
  vec3 ink = vec3(0.18, 0.19, 0.21);
  paper = mix(paper, ink, (1.0 - smoothstep(r1 - 0.02, r1, uv.y)) * 0.5);
  paper = mix(paper, ink * 0.6, (1.0 - smoothstep(r2 - 0.02, r2, uv.y)) * 0.8);
  return mix(paper, vec3(0.97), mist * 0.08 * smoothstep(0.3, 0.7, uv.y));
}

vec2 warpAt(vec2 uv, vec4 a, float s) {
  // Radial contract/dilate: s<0 samples inward → feature enlarges;
  // s>0 samples outward → feature slims toward the anchor.
  if (abs(s) < 0.001 || a.z < 0.005) return uv;
  vec2 d = uv - a.xy;
  float g = exp(-dot(d, d) / (a.z * a.z));
  return a.xy + d * (1.0 + s * g);
}

void main() {
  // Flip Y because video/canvas textures have top-left origin; optional selfie mirror on X
  vec2 uv = vec2(u_mirror > 0.5 ? 1.0 - v_uv.x : v_uv.x, 1.0 - v_uv.y);

  // 0a) V-line geometric warp: horizontally pull pixels toward the face center
  //     with a smooth ramp from the brow line (u_face.y) down to the chin (u_face.z).
  //     Sampling u_mask at the same displaced UV keeps every mask channel aligned.
  if (u_vline > 0.001 && u_face.z > 0.001) {
    float jawT = 1.0 - smoothstep(u_face.z, u_face.y, uv.y);
    float taper = jawT * (0.55 + 0.45 * jawT);
    uv.x = u_face.x + (uv.x - u_face.x) * (1.0 - u_vline * 0.30 * taper);
  }

  // 0b) Feature warp primitives: eye enlarge (contract), nose & cheek slim (dilate)
  uv = warpAt(uv, u_anchor[0], -0.20 * u_warp.x);
  uv = warpAt(uv, u_anchor[1], -0.20 * u_warp.x);
  uv = warpAt(uv, u_anchor[2],  0.22 * u_warp.y);
  uv = warpAt(uv, u_anchor[3],  0.25 * u_warp.z);
  uv = warpAt(uv, u_anchor[4],  0.25 * u_warp.z);

  vec3 orig = texture(u_video, uv).rgb;

  // Left of split line renders raw unprocessed frame for Before/After comparison
  if (u_split > 0.001 && v_uv.x < u_split) {
    outColor = vec4(orig, 1.0);
    return;
  }

  vec3 m = texture(u_mask, uv).rgb;
  float skinMask = m.r * skinGate(orig);
  float featureMask = m.g;
  float contourMask = m.b;

  vec3 col = orig;

  // 1) Bilateral skin smoothing with category-aware micro-texture retention
  //    (u_detail ≈ 0.12 silky Beauty, ≈ 0.42–0.50 pore-preserving Natural/Handsome)
  if (u_smooth > 0.005 && skinMask > 0.01) {
    vec3 smoothed = bilateralSmooth(uv, orig, u_smooth);
    vec3 fine = orig - smoothed;
    vec3 naturalSmooth = smoothed + fine * u_detail;
    col = mix(col, naturalSmooth, skinMask * u_smooth * 0.88);
  }

  // 2) Freshness grade: midtone lift, redness calming, gentle radiance
  if (u_fresh > 0.005) {
    vec3 lifted = col + (1.0 - col) * col * (0.28 * u_fresh);
    float redExcess = max(0.0, lifted.r - lifted.g - 0.08);
    lifted.r -= redExcess * 0.22 * u_fresh;
    lifted.g += redExcess * 0.06 * u_fresh;
    lifted.b += redExcess * 0.08 * u_fresh;
    lifted *= vec3(1.0 + 0.025 * u_fresh, 1.0 + 0.018 * u_fresh, 1.0 + 0.032 * u_fresh);
    col = mix(col, clamp(lifted, 0.0, 1.0), skinMask * 0.92 + 0.08);
  }

  // 2.5) K-beauty high-key brighten: luminance lift + gentle desaturation on skin
  //      for the luminous even glass-skin tone (kept inside the skin mask only)
  if (u_bright > 0.005 && skinMask > 0.01) {
    float lumaB = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 desat = mix(col, vec3(lumaB), 0.18 * u_bright);
    vec3 lifted = desat + (1.0 - desat) * (0.30 * u_bright) * (0.55 + 0.45 * (1.0 - lumaB));
    lifted *= vec3(1.0 + 0.022 * u_bright, 1.0 + 0.006 * u_bright, 1.0 + 0.010 * u_bright);
    col = mix(col, clamp(lifted, 0.0, 1.0), skinMask * u_bright * 0.85);
  }

  // 3) Category undertone & sheen balance:
  //    +u_warmth = rosy-peach Beauty glow; -u_warmth = cool matte Handsome/Studio highlight control
  if (abs(u_warmth) > 0.01 && skinMask > 0.01) {
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    if (u_warmth > 0.0) {
      vec3 rosy = col * vec3(1.0 + 0.055 * u_warmth, 1.0 + 0.018 * u_warmth, 1.0 + 0.012 * u_warmth);
      rosy += vec3(0.035, 0.018, 0.014) * u_warmth * (0.4 + 0.6 * luma);
      col = mix(col, clamp(rosy, 0.0, 1.0), skinMask * 0.78);
    } else {
      float cool = -u_warmth;
      // Soften oily specular hotspots and neutralize rosy/orange cast
      float shine = smoothstep(0.66, 0.94, luma);
      vec3 matte = col - col * (shine * 0.15 * cool);
      matte *= vec3(1.0 - 0.03 * cool, 1.0 + 0.004 * cool, 1.0 + 0.022 * cool);
      col = mix(col, clamp(matte, 0.0, 1.0), skinMask * 0.85);
    }
  }

  // 4) Structural contour (Jawline, cheekbone perimeter & brows via SkinMask B channel)
  if (u_contour > 0.01) {
    if (contourMask > 0.01) {
      float sculpt = 1.0 - contourMask * u_contour * 0.16;
      col *= sculpt;
    }
    if (skinMask > 0.01) {
      // Subtle editorial micro-contrast curve so facial planes read crisper
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      vec3 contrasted = clamp((col - 0.5) * (1.0 + 0.14 * u_contour) + 0.5, 0.0, 1.0);
      col = mix(col, contrasted, skinMask * (0.35 + 0.25 * (1.0 - luma)) * u_contour);
    }
  }

  // 5) Feature clarity: crisp eyes, lips & (when contoured) eyebrows
  float sharpMask = clamp(featureMask + contourMask * (0.45 * u_contour), 0.0, 1.0);
  if (u_clarity > 0.01 && sharpMask > 0.02) {
    vec3 blur4 = (
      texture(u_video, uv + vec2(u_texel.x, 0.0)).rgb +
      texture(u_video, uv - vec2(u_texel.x, 0.0)).rgb +
      texture(u_video, uv + vec2(0.0, u_texel.y)).rgb +
      texture(u_video, uv - vec2(0.0, u_texel.y)).rgb
    ) * 0.25;
    vec3 crisp = clamp(col + (orig - blur4) * (0.62 * u_clarity), 0.0, 1.0);
    col = mix(col, crisp, sharpMask * 0.85);
  }

  // 5.2) Makeup layer — blush (anchors 9-10) and aegyo-sal under-eye bands (0-1)
  if (u_makeup.x > 0.005 && skinMask > 0.01) {
    float bz = 0.0;
    for (int i = 9; i < 11; i++) {
      vec2 dz = (uv - u_anchor[i].xy) / max(u_anchor[i].z, 1e-3);
      bz += exp(-dot(dz, dz));
    }
    float lumaB = dot(col, vec3(0.299, 0.587, 0.114));
    // Warm pink-peach flush, luminance-modulated so it sits on the skin plane
    vec3 blushCol = col * vec3(1.05, 0.93, 0.95) + vec3(0.022, 0.005, 0.011) * (0.4 + 0.6 * lumaB);
    col = mix(col, clamp(blushCol, 0.0, 1.0), clamp(bz, 0.0, 1.0) * u_makeup.x * 0.62 * skinMask);
  }
  if (u_makeup.z > 0.005 && skinMask > 0.01) {
    // Aegyo-sal: soft elliptical band just below each eye centre
    float band = 0.0;
    for (int i = 0; i < 2; i++) {
      vec4 a = u_anchor[i];
      vec2 dz = vec2((uv.x - a.x) / (a.z * 1.5), (uv.y - (a.y - a.z * 0.9)) / (a.z * 0.30));
      band += exp(-dot(dz, dz));
    }
    vec3 puff = col * 1.035 + vec3(0.014, 0.007, 0.005);
    col = mix(col, clamp(puff, 0.0, 1.0), clamp(band, 0.0, 1.0) * u_makeup.z * 0.55 * skinMask);
  }

  // 5.4) Lips & teeth — u_lips.r carries a radial gradient over the inner-lip
  //      contour: lip tint deepens toward the centre (K-beauty gradient lips),
  //      and teeth whiten only where pixels are already bright inside the ring.
  float lipW = texture(u_lips, uv).r;
  if (u_makeup.y > 0.005 && lipW > 0.01) {
    vec3 tint = col * vec3(1.07, 0.80, 0.85);
    tint.r += 0.05 * lipW;
    col = mix(col, clamp(tint, 0.0, 1.0), lipW * u_makeup.y * 0.7);
  }
  if (u_makeup.w > 0.005 && lipW > 0.01) {
    float lumaT = dot(col, vec3(0.299, 0.587, 0.114));
    float teethW = lipW * smoothstep(0.5, 0.78, lumaT) * u_makeup.w;
    col = mix(col, clamp(col * vec3(1.10, 1.10, 1.0) + 0.02, 0.0, 1.0), teethW * 0.7);
  }

  // 5.5) Glass-skin specular: dewy highlight points on nose tip (5), forehead (6)
  //      & cheekbones (7-8) — gated to brighter skin so it reads as sheen, not glare
  if (u_warp.w > 0.005 && skinMask > 0.01) {
    float lumaG = dot(col, vec3(0.299, 0.587, 0.114));
    float zones = 0.0;
    for (int i = 5; i < 9; i++) {
      vec2 dz = (uv - u_anchor[i].xy) / max(u_anchor[i].z, 1e-3);
      zones += exp(-dot(dz, dz)) * (i == 6 ? 0.55 : i == 5 ? 0.75 : 1.0);
    }
    float spec = smoothstep(0.55, 0.92, lumaG) * zones * skinMask;
    col = col + (1.0 - col) * spec * u_warp.w * 0.5;
  }

  // 6) Subtle cool-aqua protective sheen across the masked face skin
  if (u_shield > 0.01 && skinMask > 0.01) {
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 veil = vec3(0.45, 0.94, 0.88);
    col = mix(col, col + veil * (0.045 * (0.35 + 0.65 * luma)), skinMask * u_shield);
  }

  // 7) Filmic LUT grade (whole frame — mood lives in the background too).
  //    16³ atlas: 16 horizontal tiles indexed by blue, trilinear via manual b-mix.
  if (u_lutAmt > 0.001) {
    vec3 c = clamp(col, 0.0, 1.0);
    float b = c.b * 15.0;
    float b0 = floor(b);
    float b1 = min(15.0, b0 + 1.0);
    vec2 uv0 = vec2((b0 * 16.0 + c.r * 15.0 + 0.5) / 256.0, (c.g * 15.0 + 0.5) / 16.0);
    vec2 uv1 = vec2((b1 * 16.0 + c.r * 15.0 + 0.5) / 256.0, (c.g * 15.0 + 0.5) / 16.0);
    vec3 graded = mix(texture(u_lut, uv0).rgb, texture(u_lut, uv1).rgb, fract(b));
    col = mix(col, graded, u_lutAmt);
  }

  // 7.5) Person/background split — person keeps the cel pass, backdrop becomes
  //      a procedural anime scene. personW is reused by the rim light below.
  float personW = 0.0;
  if (u_toonB.z > 0.001 && (u_scene.x > 0.5 || u_scene.y > 0.01)) {
    personW = texture(u_person, uv).r;
    if (u_scene.x > 0.5) col = mix(animeScene(u_scene.x, v_uv, u_time), col, personW);
  }

  // 8) Anime cel pass — whole-frame posterized luma, Sobel ink edges & hatch.
  //    Runs on every pixel so backgrounds and objects stylize together; the
  //    graded face can be blended back on top via u_toonB.y (Keep Face Clean).
  if (u_toonB.z > 0.001) {
    vec3 preToon = col;

    // Palette saturation (u_toonB.x: -1 sketch grayscale … +1 vivid anime)
    float lumaS = dot(col, vec3(0.299, 0.587, 0.114));
    col = clamp(mix(vec3(lumaS), col, 1.0 + u_toonB.x * 0.7), 0.0, 1.0);

    // Cel posterization — hue-preserving quantized luminance bands
    float steps = max(2.0, u_toon.y);
    float lumaC = dot(col, vec3(0.299, 0.587, 0.114));
    float band = (floor(lumaC * steps) + 0.5) / steps;
    col = clamp(col * (band / max(lumaC, 1e-3)), 0.0, 1.0);

    // Ink edges — Sobel on the raw source luma so line art tracks real detail,
    // not the beauty grade. u_toon.z is the sensitivity threshold.
    float inkLine = smoothstep(u_toon.z, u_toon.z * 1.9, edgeMag(uv, u_texel * 1.6));
    col *= 1.0 - inkLine * u_toon.x * 0.92;

    // Cross-hatch shading — 45° screen-space stripes inside shadow bands
    if (u_toon.w > 0.01) {
      float dark = 1.0 - smoothstep(0.12, 0.58, lumaC);
      float stripe = step(0.55, fract((gl_FragCoord.x + gl_FragCoord.y) / (8.0 - 3.0 * u_toon.w)));
      col *= 1.0 - dark * u_toon.w * 0.32 * stripe;
    }

    // Subject rim light — 4-tap dilation ring around the person silhouette
    if (u_scene.y > 0.01) {
      vec2 ro = u_texel * 4.0;
      float dil = max(
        max(
          texture(u_person, uv + vec2(ro.x, 0.0)).r,
          texture(u_person, uv - vec2(ro.x, 0.0)).r),
        max(
          texture(u_person, uv + vec2(0.0, ro.y)).r,
          texture(u_person, uv - vec2(0.0, ro.y)).r));
      col = mix(col, vec3(1.0), clamp(dil - personW, 0.0, 1.0) * u_scene.y);
    }

    // Keep the graded face readable over the toon base
    if (u_toonB.y > 0.01) col = mix(col, preToon, skinMask * u_toonB.y);
  }

  // 9) Robot mech pass — whole-frame mechanization: desaturated alloy tint,
  //    posterized metal bands, Sobel panel seams with emissive accents & scanlines.
  //    Runs on every pixel so all objects in frame robotify together.
  if (u_mechB.z > 0.001) {
    float lumaM = dot(col, vec3(0.299, 0.587, 0.114));

    // Alloy grade — partial desat pushed toward teal steel (u_mech.w > 0) or brass (< 0)
    vec3 axis = u_mech.w >= 0.0 ? vec3(0.72, 1.04, 1.12) : vec3(1.14, 0.98, 0.68);
    col = clamp(mix(col, vec3(lumaM), 0.5) * mix(vec3(1.0), axis, abs(u_mech.w)), 0.0, 1.0);

    // Metal plate banding — luma posterized into machined steps; band count
    // tightens as u_mech.y rises so surfaces read as pressed armor panels
    if (u_mech.y > 0.005) {
      float steps = mix(12.0, 4.0, u_mech.y);
      float band = (floor(lumaM * steps) + 0.5) / steps;
      col = mix(col, clamp(col * (band / max(lumaM, 1e-3)), 0.0, 1.0), u_mech.y * 0.75);
    }

    // Panel seams — the same Sobel field as ink, carved dark; the strongest
    // ridges emit an accent keyed to the alloy axis (cyan teal / amber brass)
    float e = edgeMag(uv, u_texel * 1.5);
    float seam = smoothstep(u_mech.z, u_mech.z * 1.9, e);
    col *= 1.0 - seam * u_mech.x * 0.8;
    if (u_mechB.y > 0.005) {
      float hot = smoothstep(u_mech.z * 2.2, u_mech.z * 3.4, e);
      vec3 glowCol = u_mech.w >= 0.0 ? vec3(0.15, 0.9, 1.0) : vec3(1.0, 0.62, 0.2);
      col += glowCol * hot * u_mechB.y * 0.6;
    }

    // Scanlines — fine horizontal grille across the whole sensor frame
    if (u_mechB.x > 0.005) {
      float s = step(0.62, fract(gl_FragCoord.y * 0.33));
      col *= 1.0 - u_mechB.x * 0.11 * s;
    }
  }

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)
  if (!sh) throw new Error('WebGL2: failed to allocate shader')
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) ?? 'unknown shader error'
    gl.deleteShader(sh)
    throw new Error(log)
  }
  return sh
}

function createTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const tex = gl.createTexture()
  if (!tex) throw new Error('WebGL2: failed to create texture')
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  return tex
}

/**
 * Zero-dependency WebGL2 beauty & freshness renderer.
 * Falls back cleanly to plain 2D rendering if WebGL2 is unavailable.
 */
export class BeautyRenderer {
  private readonly gl: WebGL2RenderingContext | null
  private readonly fallbackCtx: CanvasRenderingContext2D | null = null
  private readonly program: WebGLProgram | null = null
  private readonly vao: WebGLVertexArrayObject | null = null
  private readonly videoTex: WebGLTexture | null = null
  private readonly maskTex: WebGLTexture | null = null
  private readonly lutTex: WebGLTexture | null = null
  private readonly lipsTex: WebGLTexture | null = null
  private readonly personTex: WebGLTexture | null = null
  private lutKey: Uint8Array | null = null
  private readonly uniforms: Record<string, WebGLUniformLocation | null> = {}

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    })
    this.gl = gl

    if (!gl) {
      this.fallbackCtx = canvas.getContext('2d')
      return
    }

    const vs = compile(gl, gl.VERTEX_SHADER, VERT_SRC)
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG_SRC)
    const program = gl.createProgram()!
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.linkProgram(program)
    gl.deleteShader(vs)
    gl.deleteShader(fs)

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? 'WebGL2 program link failed')
    }
    this.program = program

    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)
    const buf = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    )
    const posLoc = gl.getAttribLocation(program, 'a_pos')
    gl.enableVertexAttribArray(posLoc)
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)
    this.vao = vao

    this.videoTex = createTexture(gl)
    this.maskTex = createTexture(gl)
    this.lutTex = createTexture(gl)
    // Neutral 1x1 LUT so u_lut always has a valid binding
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex)
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array([128, 128, 128, 255]),
    )

    this.lipsTex = createTexture(gl)
    gl.bindTexture(gl.TEXTURE_2D, this.lipsTex)
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 255]),
    )

    // All-person 1×1 default: scene composite is a no-op until a real
    // segmentation mask is uploaded
    this.personTex = createTexture(gl)
    gl.bindTexture(gl.TEXTURE_2D, this.personTex)
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array([255, 255, 255, 255]),
    )

    for (const name of [
      'u_video',
      'u_mask',
      'u_texel',
      'u_smooth',
      'u_detail',
      'u_fresh',
      'u_warmth',
      'u_contour',
      'u_clarity',
      'u_shield',
      'u_bright',
      'u_vline',
      'u_face',
      'u_anchor[0]',
      'u_warp',
      'u_lips',
      'u_makeup',
      'u_lut',
      'u_lutAmt',
      'u_toon',
      'u_toonB',
      'u_mech',
      'u_mechB',
      'u_person',
      'u_scene',
      'u_time',
      'u_mech',
      'u_mechB',
      'u_mirror',
      'u_split',
    ]) {
      this.uniforms[name] = gl.getUniformLocation(program, name)
    }
  }

  get hasWebGL(): boolean {
    return this.gl !== null
  }

  render(
    source: HTMLVideoElement | HTMLImageElement,
    maskCanvas: HTMLCanvasElement,
    params: BeautyParams,
    lipsCanvas?: HTMLCanvasElement,
    personCanvas?: HTMLCanvasElement,
  ): void {
    const w = this.canvas.width
    const h = this.canvas.height
    if (!w || !h) return

    const gl = this.gl
    if (!gl || !this.program || !this.vao || !this.videoTex || !this.maskTex) {
      const ctx = this.fallbackCtx
      if (!ctx) return
      ctx.save()
      if (params.mirror) {
        ctx.translate(w, 0)
        ctx.scale(-1, 1)
      }
      ctx.drawImage(source, 0, 0, w, h)
      ctx.restore()
      return
    }

    gl.viewport(0, 0, w, h)
    gl.useProgram(this.program)
    gl.bindVertexArray(this.vao)

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.uniform1i(this.uniforms.u_video, 0)

    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas)
    gl.uniform1i(this.uniforms.u_mask, 1)

    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, this.lipsTex)
    if (lipsCanvas) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, lipsCanvas)
    }
    gl.uniform1i(this.uniforms.u_lips, 3)

    gl.activeTexture(gl.TEXTURE4)
    gl.bindTexture(gl.TEXTURE_2D, this.personTex)
    if (personCanvas) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, personCanvas)
    }
    gl.uniform1i(this.uniforms.u_person, 4)

    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex)
    if (params.lut && this.lutKey !== params.lut.pixels) {
      gl.texImage2D(
        gl.TEXTURE_2D, 0, gl.RGBA, 256, 16, 0, gl.RGBA, gl.UNSIGNED_BYTE,
        params.lut.pixels,
      )
      this.lutKey = params.lut.pixels
    }
    gl.uniform1i(this.uniforms.u_lut, 2)
    gl.uniform1f(this.uniforms.u_lutAmt, params.lut?.amount ?? 0)

    // Scale blur footprint gently with resolution so 512px and 1080p look consistent
    const resScale = Math.max(1, h / 540)
    gl.uniform2f(this.uniforms.u_texel, resScale / w, resScale / h)
    gl.uniform1f(this.uniforms.u_smooth, params.smooth)
    gl.uniform1f(this.uniforms.u_detail, params.detailKeep ?? 0.12)
    gl.uniform1f(this.uniforms.u_fresh, params.fresh)
    gl.uniform1f(this.uniforms.u_warmth, params.warmth ?? 0)
    gl.uniform1f(this.uniforms.u_contour, params.contour ?? 0)
    gl.uniform1f(this.uniforms.u_clarity, params.clarity ?? params.fresh)
    gl.uniform1f(this.uniforms.u_shield, params.shield)
    gl.uniform1f(this.uniforms.u_bright, params.bright ?? 0)
    gl.uniform1f(this.uniforms.u_vline, params.vline ?? 0)
    const f = params.faceUv
    gl.uniform3f(this.uniforms.u_face, f?.[0] ?? 0.5, f?.[1] ?? 0.6, f?.[2] ?? 0)
    if (params.anchors && params.anchors.length >= 44) {
      gl.uniform4fv(this.uniforms['u_anchor[0]'], params.anchors, 0, 44)
    }
    const wp = params.warp ?? ZERO_WARP
    gl.uniform4f(this.uniforms.u_warp, wp[0], wp[1], wp[2], wp[3])
    const mk = params.makeup ?? ZERO_WARP
    gl.uniform4f(this.uniforms.u_makeup, mk[0], mk[1], mk[2], mk[3])
    const tn = params.toon
    gl.uniform4f(
      this.uniforms.u_toon,
      tn?.ink ?? 0,
      tn?.cel ?? 0,
      tn?.edge ?? 0,
      tn?.hatch ?? 0,
    )
    gl.uniform4f(this.uniforms.u_toonB, tn?.sat ?? 0, tn?.faceKeep ?? 0, tn ? 1 : 0, 0)
    const mc = params.mech
    gl.uniform4f(
      this.uniforms.u_mech,
      mc?.seam ?? 0,
      mc?.plate ?? 0,
      mc?.edge ?? 0,
      mc?.tint ?? 0,
    )
    gl.uniform4f(this.uniforms.u_mechB, mc?.scan ?? 0, mc?.glow ?? 0, mc ? 1 : 0, 0)
    gl.uniform4f(this.uniforms.u_scene, params.scene ?? 0, params.outline ?? 0, 0, 0)
    gl.uniform1f(this.uniforms.u_time, params.time ?? 0)
    gl.uniform1f(this.uniforms.u_mirror, params.mirror ? 1 : 0)
    gl.uniform1f(this.uniforms.u_split, params.split)

    gl.drawArrays(gl.TRIANGLES, 0, 6)
    gl.bindVertexArray(null)
  }

  dispose(): void {
    const gl = this.gl
    if (!gl) return
    if (this.videoTex) gl.deleteTexture(this.videoTex)
    if (this.maskTex) gl.deleteTexture(this.maskTex)
    if (this.lutTex) gl.deleteTexture(this.lutTex)
    if (this.lipsTex) gl.deleteTexture(this.lipsTex)
    if (this.personTex) gl.deleteTexture(this.personTex)
    if (this.vao) gl.deleteVertexArray(this.vao)
    if (this.program) gl.deleteProgram(this.program)
  }
}
