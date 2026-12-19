// GLSL for sky, water and distant land. The sky function is shared so the
// water reflects exactly the sky that is drawn, and the horizon fog matches.

export const MAX_RIPPLES = 24;

export const SKY_COMMON = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform vec3 uCloudLight;
uniform vec3 uCloudDark;
uniform float uSunSize;
uniform float uSunGlow;
uniform float uCloudCover;
uniform float uCloudSpeed;
uniform float uTime;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p, int oct) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) {
    if (i >= oct) break;
    s += a * vnoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}

// Sky radiance for a view direction. 'oct' trades cloud detail for speed.
vec3 skyColor(vec3 dir, int oct) {
  float y = max(dir.y, 0.0);
  float t = pow(y, 0.5);
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.45, t));
  col = mix(col, uZenith, smoothstep(0.35, 1.0, t));

  float sd = max(dot(dir, uSunDir), 0.0);
  // Wide warm glow hugging the horizon toward the sun.
  float band = exp(-y * 9.0);
  col += uSunColor * uSunGlow * (pow(sd, 6.0) * 0.32 * (0.5 + band) + pow(sd, 90.0) * 0.6);

  if (uCloudCover > 0.0) {
    vec2 uv = dir.xz / (y + 0.09) * 0.55;
    uv += vec2(uTime * uCloudSpeed * 9.0, uTime * uCloudSpeed * 2.5);
    float n = fbm(uv * 1.15, oct);
    float lo = 1.0 - uCloudCover;
    float cov = smoothstep(lo * 0.9, lo * 0.9 + 0.32, n);
    float shade = fbm(uv * 2.3 + 5.0, max(oct - 1, 1));
    vec3 cc = mix(uCloudDark, uCloudLight, smoothstep(0.25, 0.75, shade));
    cc += uSunColor * pow(sd, 5.0) * 0.45 * uSunGlow;
    float fade = smoothstep(0.0, 0.16, y);
    col = mix(col, cc, cov * fade * 0.92);
  }

  if (uSunSize > 0.0) {
    float a = acos(clamp(dot(dir, uSunDir), -1.0, 1.0));
    float disc = smoothstep(uSunSize, uSunSize * 0.8, a);
    // The sun sinks into the haze: dim it right at the horizon.
    disc *= smoothstep(-0.004, 0.02, dir.y);
    col = mix(col, uSunColor * 1.6, disc);
  }
  return col;
}

// What the far haze looks like when looking horizontally along dir.
vec3 hazeColor(vec3 dir) {
  return skyColor(normalize(vec3(dir.x, 0.0, dir.z)), 1);
}
`;

export const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // pin to the far plane
}
`;

export const SKY_FRAG = /* glsl */ `
${SKY_COMMON}
varying vec3 vDir;
void main() {
  vec3 col = skyColor(normalize(vDir), 4);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const WATER_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const WATER_FRAG = /* glsl */ `
#define MAX_RIPPLES ${MAX_RIPPLES}
${SKY_COMMON}
uniform vec3 uCam;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform float uWave;
uniform float uGlitter;
uniform float uFog;
uniform float uRain;
uniform vec4 uRipples[MAX_RIPPLES]; // x, z, startTime, amplitude
varying vec3 vWorld;

vec2 sineGrad(vec2 p, vec2 dir, float freq, float amp, float speed) {
  float ph = dot(p, dir) * freq + uTime * speed;
  return dir * (amp * freq * cos(ph));
}

// Ring ripple: radial derivative of h = A * exp(-x^2/w^2) * cos(kx), x = r - R.
vec2 ringGrad(vec2 d, float radius, float w, float k, float A) {
  float dl = length(d) + 1e-4;
  float x = dl - radius;
  float env = exp(-x * x / (w * w));
  float dh = A * env * (-2.0 * x / (w * w) * cos(k * x) - k * sin(k * x));
  return dh * d / dl;
}

void main() {
  vec3 toCam = uCam - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec2 p = vWorld.xz;

  // Gentle, mostly-still surface: a few long swells plus fine noise.
  float lod = 1.0 / (1.0 + dist * 0.025);
  vec2 g = vec2(0.0);
  g += sineGrad(p, normalize(vec2(0.3, 1.0)), 0.45, 0.010, 0.55);
  g += sineGrad(p, normalize(vec2(-0.8, 0.6)), 0.83, 0.006, 0.8);
  g += sineGrad(p, normalize(vec2(0.9, 0.2)), 1.7, 0.0028, 1.3);
  g += sineGrad(p, normalize(vec2(-0.2, -1.0)), 3.1, 0.0014, 1.9);
  vec2 q = p * 1.3 + vec2(uTime * 0.05, -uTime * 0.04);
  float e = 0.08;
  float n0 = vnoise(q);
  g += vec2(vnoise(q + vec2(e, 0.0)) - n0, vnoise(q + vec2(0.0, e)) - n0) / e * 0.012;
  g *= uWave * lod;

  // Impact ripples from the stone.
  for (int i = 0; i < MAX_RIPPLES; i++) {
    vec4 r = uRipples[i];
    if (r.w <= 0.0) continue;
    float age = uTime - r.z;
    if (age < 0.0 || age > 7.0) continue;
    float radius = 0.04 + age * 0.85;
    float w = 0.10 + age * 0.07;
    float k = 22.0 / (1.0 + age * 0.7);
    float A = r.w * exp(-age * 0.75) / (1.0 + radius * 1.2);
    g += ringGrad(p - r.xy, radius, w, k, A);
  }

  // Raindrop rings: one drop per grid cell on a random timer (two layers).
  if (uRain > 0.0 && dist < 45.0) {
    float fade = uRain * (1.0 - smoothstep(12.0, 45.0, dist));
    for (int l = 0; l < 2; l++) {
      float fl = float(l);
      float scale = 1.7 + fl * 0.6;
      vec2 cp = p * scale + fl * vec2(0.37, 0.71);
      vec2 cell = floor(cp);
      vec2 f = fract(cp) - 0.5;
      float h = hash12(cell + fl * 13.0);
      vec2 off = (vec2(hash12(cell + 3.1), hash12(cell + 7.7)) - 0.5) * 0.3;
      float tt = fract(uTime * (0.55 + h * 0.3) + h * 7.0);
      vec2 gg = ringGrad(f - off, 0.02 + tt * 0.3, 0.045, 55.0, 0.0022 * (1.0 - tt));
      g += gg * scale * fade;
    }
  }

  vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 R = reflect(-V, n);
  R.y = abs(R.y);
  vec3 refl = skyColor(R, 3);

  float cosT = clamp(dot(n, V), 0.0, 1.0);
  float fres = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
  vec3 body = mix(uDeep, uShallow, smoothstep(0.0, 0.25, 1.0 - cosT) * 0.6);
  vec3 col = mix(body, refl, fres);

  // Sun glitter path (sunset).
  float sd = max(dot(R, uSunDir), 0.0);
  col += uSunColor * uGlitter * (pow(sd, 600.0) * 6.0 + pow(sd, 60.0) * 0.1);

  float fogF = 1.0 - exp(-dist * uFog);
  col = mix(col, hazeColor(-V), fogF);

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const LAND_VERT = /* glsl */ `
attribute float aH;
varying vec3 vWorld;
varying float vH;
void main() {
  vH = aH;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

// Distant land: colour varies smoothly along the shore in broad patches
// (groups of trees turning, rock and grass), with a fine foliage texture and
// darker shading toward the waterline. No per-vertex colours, so no stripes.
export const LAND_FRAG = /* glsl */ `
${SKY_COMMON}
uniform vec3 uCam;
uniform float uFog;
uniform float uMist;
uniform float uReflect;
uniform vec3 uPal0;
uniform vec3 uPal1;
uniform vec3 uPal2;
uniform float uTexture;
varying vec3 vWorld;
varying float vH;
void main() {
  vec3 toCam = uCam - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;

  // Arc length along the shore, in metres.
  float s = atan(vWorld.x, -vWorld.z) * length(vWorld.xz);
  float y = vWorld.y * (uReflect > 0.5 ? -1.0 : 1.0);
  float broad = fbm(vec2(s / 38.0, 1.7), 3);
  float spots = vnoise(vec2(s / 9.0, y / 7.0 + 4.1));
  vec3 col = mix(uPal0, uPal1, smoothstep(0.35, 0.65, broad));
  col = mix(col, uPal2, smoothstep(0.6, 0.85, spots) * 0.75);
  // Foliage / rock texture: soft clumps, not lines.
  float clump = vnoise(vec2(s / 1.6, y / 1.3)) * 0.6 + vnoise(vec2(s / 0.6, y / 0.5)) * 0.4;
  col *= 1.0 + (clump - 0.5) * 0.35 * uTexture;
  // Darker near the waterline, a touch of sky light on top.
  col *= mix(0.62, 1.0, smoothstep(0.0, 0.85, vH));

  float fogF = 1.0 - exp(-dist * uFog * 0.42);
  // Mist pools low, near the water line.
  fogF = clamp(fogF + uMist * (1.0 - smoothstep(0.0, 0.6, vH)), 0.0, 0.97);
  col = mix(col, hazeColor(-V), fogF);
  float a = 1.0;
  if (uReflect > 0.5) {
    a = 0.38 * (1.0 - smoothstep(0.15, 1.0, vH));
    col = mix(col, hazeColor(-V), 0.3);
  }
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const SPLASH_VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
varying float vAlpha;
uniform float uScale;
void main() {
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = max(aSize * uScale / -mv.z, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;

export const SPLASH_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = smoothstep(0.5, 0.15, d) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
  #include <colorspace_fragment>
}
`;
