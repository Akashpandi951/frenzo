export const BACKDROP_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const BACKDROP_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform float u_time;
uniform vec2 u_resolution;
uniform vec2 u_pointer;
uniform vec3 u_bgColor;
uniform vec3 u_primaryColor;
uniform vec3 u_secondaryColor;
uniform vec3 u_accentColor;
uniform float u_isLight;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec2 uv = vUv;
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);

  // Subtle architectural grid lines so real optical refraction & dispersion are visibly verifiable
  vec2 gridUv = p * 14.0;
  vec2 gridCell = abs(fract(gridUv - 0.5) - 0.5) / fwidth(gridUv);
  float gridLine = 1.0 - min(min(gridCell.x, gridCell.y), 1.0);

  // Flowing energy ribbons matching FRENZO gold / electric blue / purple palette
  float t = u_time * 0.18;
  float n1 = noise(p * 2.6 + vec2(t, -t * 0.6));
  float n2 = noise(p * 4.2 - vec2(t * 0.8, t * 0.5));

  vec2 c1 = vec2(-0.42 * aspect, 0.22) + (u_pointer - 0.5) * 0.08;
  vec2 c2 = vec2(0.45 * aspect, -0.18) - (u_pointer - 0.5) * 0.06;
  vec2 c3 = vec2(0.0, 0.35);

  float orb1 = exp(-dot(p - c1, p - c1) * 2.6);
  float orb2 = exp(-dot(p - c2, p - c2) * 2.4);
  float orb3 = exp(-dot(p - c3, p - c3) * 3.8);

  vec3 base = u_bgColor;
  float energyGain = mix(0.42, 0.24, u_isLight);
  vec3 col = base
    + u_secondaryColor * orb1 * energyGain * (0.75 + 0.35 * n1)
    + u_accentColor * orb2 * energyGain * (0.75 + 0.35 * n2)
    + u_primaryColor * orb3 * (energyGain * 0.55);

  // Crisp subtle spatial line grid for optical refraction depth cues
  vec3 gridTint = mix(u_primaryColor, u_secondaryColor, 0.5);
  col = mix(col, gridTint, gridLine * mix(0.085, 0.055, u_isLight));

  // Soft radial vignette
  float vig = smoothstep(1.35, 0.25, length(p));
  col *= mix(0.84, 1.04, vig);

  gl_FragColor = vec4(col, 1.0);
}
`;

export const OPTICAL_GLASS_VERT = /* glsl */ `
attribute vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

export const OPTICAL_GLASS_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D u_backdropTex;
uniform vec2 u_viewportPx;
uniform vec4 u_rectPx;        // x, y (from top-left), width, height in CSS px
uniform float u_radiusPx;
uniform float u_ior;
uniform float u_dispersion;
uniform float u_shoulderPx;
uniform float u_thicknessPx;
uniform float u_absorption;
uniform float u_fresnelPower;
uniform float u_fresnelIntensity;
uniform float u_specularIntensity;
uniform float u_transmission;
uniform vec4 u_tintColor;
uniform vec2 u_pointerPx;
uniform float u_hoverImpulse;
uniform float u_reducedMotion;
uniform float u_qualityMode;  // 2.0 = ultra (RGB dispersion), 1.0 = balanced (single pass)

float sdRoundedBox(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - halfSize + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec2 sdfGradient(vec2 p, vec2 halfSize, float r) {
  float eps = 1.0;
  float dx = sdRoundedBox(p + vec2(eps, 0.0), halfSize, r) - sdRoundedBox(p - vec2(eps, 0.0), halfSize, r);
  float dy = sdRoundedBox(p + vec2(0.0, eps), halfSize, r) - sdRoundedBox(p - vec2(0.0, eps), halfSize, r);
  vec2 g = vec2(dx, dy);
  float len = length(g);
  return len > 0.0001 ? g / len : vec2(0.0, 0.0);
}

void main() {
  // Convert WebGL bottom-left gl_FragCoord into top-left CSS pixel space
  vec2 fragPx = vec2(gl_FragCoord.x, u_viewportPx.y - gl_FragCoord.y);
  vec2 rectCenter = u_rectPx.xy + u_rectPx.zw * 0.5;
  vec2 halfSize = max(u_rectPx.zw * 0.5, vec2(2.0));
  float r = clamp(u_radiusPx, 1.0, min(halfSize.x, halfSize.y));

  vec2 localP = fragPx - rectCenter;
  float sdf = sdRoundedBox(localP, halfSize, r);

  // Outside rounded box -> discard cleanly
  float aa = 1.25;
  float mask = 1.0 - smoothstep(-aa, aa, sdf);
  if (mask <= 0.001) discard;

  // Curved SDF shoulder profile (rim bends strongly, center stays optically clean & legible)
  float shoulder = clamp((sdf + u_shoulderPx) / max(u_shoulderPx, 1.0), 0.0, 1.0);
  float curve = shoulder * shoulder * (3.0 - 2.0 * shoulder);

  vec2 grad = sdfGradient(localP, halfSize, r);
  // Subtle pointer ripple impulse on active hover
  vec2 pointerDelta = fragPx - u_pointerPx;
  float pointerDist = length(pointerDelta);
  float ripple = (1.0 - u_reducedMotion) * u_hoverImpulse * exp(-pointerDist * 0.012) * 0.16;
  vec2 rippleDir = pointerDist > 1.0 ? pointerDelta / pointerDist : vec2(0.0);

  vec3 normal = normalize(vec3(
    grad.x * curve * 0.88 + rippleDir.x * ripple,
    -grad.y * curve * 0.88 - rippleDir.y * ripple,
    sqrt(max(0.08, 1.0 - min(0.92, dot(grad * curve * 0.88, grad * curve * 0.88))))
  ));

  vec3 incident = vec3(0.0, 0.0, -1.0);
  vec2 baseUv = vec2(gl_FragCoord.x / u_viewportPx.x, gl_FragCoord.y / u_viewportPx.y);
  vec3 refracted;

  if (u_qualityMode > 1.5 && u_dispersion > 0.0001) {
    vec3 rayR = refract(incident, normal, 1.0 / max(1.05, u_ior - u_dispersion));
    vec3 rayG = refract(incident, normal, 1.0 / u_ior);
    vec3 rayB = refract(incident, normal, 1.0 / (u_ior + u_dispersion));

    vec2 offR = (u_thicknessPx * rayR.xy / max(-rayR.z, 0.18)) / u_viewportPx;
    vec2 offG = (u_thicknessPx * rayG.xy / max(-rayG.z, 0.18)) / u_viewportPx;
    vec2 offB = (u_thicknessPx * rayB.xy / max(-rayB.z, 0.18)) / u_viewportPx;

    float rCh = texture2D(u_backdropTex, clamp(baseUv + vec2(offR.x, -offR.y), 0.002, 0.998)).r;
    float gCh = texture2D(u_backdropTex, clamp(baseUv + vec2(offG.x, -offG.y), 0.002, 0.998)).g;
    float bCh = texture2D(u_backdropTex, clamp(baseUv + vec2(offB.x, -offB.y), 0.002, 0.998)).b;
    refracted = vec3(rCh, gCh, bCh);
  } else {
    vec3 rayG = refract(incident, normal, 1.0 / u_ior);
    vec2 offG = (u_thicknessPx * rayG.xy / max(-rayG.z, 0.18)) / u_viewportPx;
    refracted = texture2D(u_backdropTex, clamp(baseUv + vec2(offG.x, -offG.y), 0.002, 0.998)).rgb;
  }

  // Beer-Lambert optical slab absorption + controlled surface tint
  float opticalDepth = mix(0.45, 1.0, curve) * u_absorption;
  vec3 glassColor = mix(refracted, u_tintColor.rgb, clamp(u_tintColor.a + opticalDepth, 0.0, 0.88));

  // Schlick Fresnel edge reflection
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  float NdotV = clamp(dot(normal, viewDir), 0.0, 1.0);
  float F0 = pow((1.0 - u_ior) / (1.0 + u_ior), 2.0);
  float fresnel = F0 + (1.0 - F0) * pow(1.0 - NdotV, u_fresnelPower);

  // Top-left bevel + pointer-tracking specular glint
  vec2 ptrNorm = clamp((u_pointerPx - rectCenter) / max(halfSize, vec2(1.0)), -1.5, 1.5);
  vec3 lightDir = normalize(mix(vec3(-0.45, 0.65, 0.78), vec3(ptrNorm.x * 0.7, -ptrNorm.y * 0.7, 0.82), 1.0 - u_reducedMotion));
  vec3 halfVec = normalize(lightDir + viewDir);
  float spec = pow(max(dot(normal, halfVec), 0.0), 42.0) * u_specularIntensity;

  // Crisp upper-edge specular rim
  float rimBand = smoothstep(-2.4, 0.0, sdf) * (1.0 - smoothstep(-0.3, 1.0, sdf));
  float topRimBias = clamp((-localP.y / max(halfSize.y, 1.0)) * 0.5 + 0.65, 0.25, 1.0);

  vec3 finalCol = glassColor
    + vec3(1.0, 0.96, 0.88) * (fresnel * u_fresnelIntensity * curve)
    + vec3(1.0, 0.98, 0.92) * spec
    + vec3(1.0, 0.94, 0.82) * (rimBand * topRimBias * 0.34);

  gl_FragColor = vec4(finalCol, mask * u_transmission);
}
`;
