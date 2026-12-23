/**
 * The photo engine's maths, written once and run in two places.
 *
 * The text below is the part of GLSL that is also JavaScript: scalar floats, `if`, and functions both
 * languages share. glsl() turns it into the live preview's shader; compile() turns it into the loop
 * that renders exports and gallery photos. Change a formula here and both change together, so the
 * picture on screen stays the picture that gets saved.
 *
 * Rules for editing: scalars only, always write 1.0 and not 1, declare with `float`, no `const`.
 */

/** Position in the finished picture (u, v) → position in the original file (sx, sy), all 0–1. */
const GEOMETRY = `
  float fx = (cropX + u * cropW - 0.5) * frameW * fit;
  float fy = (cropY + v * cropH - 0.5) * frameH * fit;
  float gx = fx * cosA + fy * sinA;
  float gy = fy * cosA - fx * sinA;
  float den = 1.0 + tiltH * gx + tiltV * gy;
  gx = gx / den;
  gy = gy / den;
  float bend = 1.0 + lens * (gx * gx + gy * gy) * 4.0 / (frameW * frameW + frameH * frameH);
  float ox = gx * bend / frameW + 0.5;
  float oy = gy * bend / frameH + 0.5;
  if (flop > 0.5) { ox = 1.0 - ox; }
  if (flip > 0.5) { oy = 1.0 - oy; }
  float sx = ox;
  float sy = oy;
  if (turn > 0.5) { sx = oy; sy = 1.0 - ox; }
  if (turn > 1.5) { sx = 1.0 - ox; sy = 1.0 - oy; }
  if (turn > 2.5) { sx = 1.0 - oy; sy = ox; }
`;

const FUNCTIONS = `
float coverage(float kind, float px, float py, float a, float b, float c, float d, float e, float f, float raster, float lum, float cr, float cb) {
  if (kind < 1.5) {
    float dx = c - a;
    float dy = d - b;
    return 1.0 - smoothstep(0.0, 1.0, ((px - a) * dx + (py - b) * dy) / max(dx * dx + dy * dy, 0.000001));
  }
  if (kind < 2.5) {
    float qx = ((px - a) * cos(e) + (py - b) * sin(e)) / max(c, 0.001);
    float qy = ((py - b) * cos(e) - (px - a) * sin(e)) / max(d, 0.001);
    return 1.0 - smoothstep(1.0 - f, 1.001, sqrt(qx * qx + qy * qy));
  }
  if (kind < 3.5) { return raster; }
  if (kind < 4.5) { return smoothstep(a - c, a + 0.001, lum) * (1.0 - smoothstep(b - 0.001, b + c, lum)); }
  float away = sqrt((cr - a) * (cr - a) + (cb - b) * (cb - b));
  return 1.0 - smoothstep(c * 0.5, c, away);
}
float fringe(float r, float g, float b, float r1, float g1, float b1, float r0, float g0, float b0, float close, float far) {
  float y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  float lit = 0.2126 * r1 + 0.7152 * g1 + 0.0722 * b1;
  float dim = 0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0;
  float cr = (r0 - dim) / max(dim, 0.04);
  float cb = (b0 - dim) / max(dim, 0.04);
  float dr = (r1 - lit) / max(lit, 0.04);
  float db = (b1 - lit) / max(lit, 0.04);
  float near = max(close, far * 0.7 * smoothstep(0.15, 0.6, sqrt(dr * dr + db * db)));
  dr = dr - cr;
  db = db - cb;
  float dy = lit - dim;
  float pr = (r - y) / max(y, 0.04) - cr;
  float pb = (b - y) / max(y, 0.04) - cb;
  float py = y - dim;
  float size = dr * dr + db * db + dy * dy;
  float along = (pr * dr + pb * db + py * dy) / max(size, 0.000001);
  float off = pr * pr + pb * pb + py * py - along * along * size;
  return near * smoothstep(0.15, 0.65, along) * (1.0 - smoothstep(0.3, 1.2, off / max(size, 0.000001))) * smoothstep(0.01, 0.05, size);
}
float lifted(float light, float by) {
  if (by < 0.0) { return light * (1.0 + max(by, -1.0)); }
  float most = min(by, 4.0);
  return light * (1.0 + most) / (1.0 + most * pow(max(light, 0.000001), 1.0 + 1.0 / max(most, 1.0)));
}
float tone(float p, float con, float whi, float bla) {
  float q = 1.0 - p;
  return p + con * 1.8 * p * q * (p - 0.46) + whi * 0.16 * p * p * p + bla * 0.16 * q * q * q;
}
`;

/**
 * One pixel. In: r g b (source), nr ng nb (softened source), mid (medium blur), guideA guideB and
 * hazeA hazeB (edge-aware brightness and haze around it), edge (vignette weight), speck (grain) and
 * the effective settings.
 * Out: r g b, ready to display.
 */
const PIXEL = `
  float y0 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  float y = y0;
  float fine = y - (0.2126 * nr + 0.7152 * ng + 0.0722 * nb);
  if (noise > 0.0) {
    float edgeness = fine / (0.015 + 0.06 * noise);
    float soft = noise / (1.0 + edgeness * edgeness);
    r = r + soft * (nr - r);
    g = g + soft * (ng - g);
    b = b + soft * (nb - b);
    y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  float base = clamp(guideA * y0 + guideB, 0.0, 1.0);
  float haze = clamp(hazeA * y0 + hazeB, 0.0, 1.0);
  float detail = clamp(fine * sharpen * 2.2, -0.12, 0.12) + (y0 - mid) * tex * 0.8
    + (y0 - base) * cla * 2.6 * y0 * (1.0 - y0);
  float lr = dec(clamp(r + detail, 0.0, 1.0));
  float lg = dec(clamp(g + detail, 0.0, 1.0));
  float lb = dec(clamp(b + detail, 0.0, 1.0));
  float ly = dec(base);

  if (deh > 0.0) {
    float clear = max(1.0 - 0.9 * deh * haze, 0.15);
    float veil = air * (1.0 - clear);
    lr = max(lr - veil, 0.0) / clear;
    lg = max(lg - veil, 0.0) / clear;
    lb = max(lb - veil, 0.0) / clear;
    ly = max(ly - veil, 0.0) / clear;
  }
  if (deh < 0.0) {
    float mist = -0.6 * deh * (0.35 + 0.65 * haze);
    lr = mix(lr, air, mist);
    lg = mix(lg, air, mist);
    lb = mix(lb, air, mist);
    ly = mix(ly, air, mist);
  }
  if (tem != 0.0 || tin != 0.0) {
    float wr = exp2(tem * 0.6);
    float wg = exp2(tin * -0.4);
    float wb = exp2(tem * -0.6);
    float level = 0.2126 * wr + 0.7152 * wg + 0.0722 * wb;
    lr = lr * wr / level;
    lg = lg * wg / level;
    lb = lb * wb / level;
  }
  float push = vignette * edge * 2.4;
  if (ev != 0.0 || hil != 0.0 || sha != 0.0 || push != 0.0) {
    float lit = enc(roll(unroll(ly) * exp2(ev)));
    float gain = exp2(ev + push + sha * 1.8 * (1.0 - smoothstep(0.05, 0.62, lit)) + hil * 1.35 * smoothstep(0.32, 0.95, lit));
    lr = roll(unroll(lr) * gain);
    lg = roll(unroll(lg) * gain);
    lb = roll(unroll(lb) * gain);
  }
  r = enc(min(lr, 1.0));
  g = enc(min(lg, 1.0));
  b = enc(min(lb, 1.0));

  if (con != 0.0 || whi != 0.0 || bla != 0.0) {
    float l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    float lift = tone(l, con, whi, bla) - l;
    r = 0.5 * (r + lift + tone(r, con, whi, bla));
    g = 0.5 * (g + lift + tone(g, con, whi, bla));
    b = 0.5 * (b + lift + tone(b, con, whi, bla));
  }
  if (curved > 0.5) {
    r = curveR(clamp(r, 0.0, 1.0));
    g = curveG(clamp(g, 0.0, 1.0));
    b = curveB(clamp(b, 0.0, 1.0));
  }

  if (coloured > 0.5) {
    lr = dec(clamp(r, 0.0, 1.0));
    lg = dec(clamp(g, 0.0, 1.0));
    lb = dec(clamp(b, 0.0, 1.0));
    float c1 = cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    float c2 = cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    float c3 = cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    float light = 0.2104542553 * c1 + 0.7936177850 * c2 - 0.0040720468 * c3;
    float ca = 1.9779984951 * c1 - 2.4285922050 * c2 + 0.4505937099 * c3;
    float cb = 0.0259040371 * c1 + 0.7827717662 * c2 - 0.8086757660 * c3;
    float across = 1.0 + turnA;
    float reach = max(1.0, sqrt(across * across + turnB * turnB));
    float turned = (ca * across - cb * turnB) / reach;
    cb = (ca * turnB + cb * across) / reach;
    ca = turned;
    if (dyed > 0.0) {
      float most = max(dyed, 1.0);
      light = lifted(light, dyeL / most);
      ca = (ca * (most - dyed) + light * dyeA) / most;
      cb = (cb * (most - dyed) + light * dyeB) / most;
    }
    float chroma = sqrt(ca * ca + cb * cb);
    float hue = atan(cb, ca + 0.0000001) / 6.283185307;
    if (hue < 0.0) { hue = hue + 1.0; }
    float vivid = smoothstep(0.01, 0.07, chroma);
    float skin = 1.0 - 0.6 * smoothstep(0.06, 0.12, hue) * (1.0 - smoothstep(0.2, 0.26, hue));
    light = light * (1.0 + 0.4 * bandLight(hue) * vivid);
    chroma = chroma * (1.0 + sat) * (1.0 + bandChroma(hue) * vivid)
      * (1.0 + vib * skin * (1.0 - smoothstep(0.02, 0.24, chroma)));
    hue = (hue + bandHue(hue) * vivid) * 6.283185307;
    chroma = max(chroma, 0.0) * (1.0 - mono);
    float dark = 1.0 - smoothstep(0.0, 0.62 + balance, light);
    float bright = smoothstep(0.45 + balance, 1.0, light);
    float centre = 1.0 - dark - bright;
    ca = chroma * cos(hue) + dark * darkA + centre * midA + bright * brightA;
    cb = chroma * sin(hue) + dark * darkB + centre * midB + bright * brightB;
    light = clamp(light + dark * darkL + centre * midL + bright * brightL, 0.0, 1.0);
    c1 = light + 0.3963377774 * ca + 0.2158037573 * cb;
    c2 = light - 0.1055613458 * ca - 0.0638541728 * cb;
    c3 = light - 0.0894841775 * ca - 1.2914855480 * cb;
    c1 = c1 * c1 * c1;
    c2 = c2 * c2 * c2;
    c3 = c3 * c3 * c3;
    lr = 4.0767416621 * c1 - 3.3077115913 * c2 + 0.2309699292 * c3;
    lg = -1.2684380046 * c1 + 2.6097574011 * c2 - 0.3413193965 * c3;
    lb = -0.0041960863 * c1 - 0.7034186147 * c2 + 1.7076147010 * c3;
    float grey = clamp(0.2126 * lr + 0.7152 * lg + 0.0722 * lb, 0.0, 1.0);
    float top = max(lr, max(lg, lb));
    float low = min(lr, min(lg, lb));
    float inside = 1.0;
    if (top > 1.0) { inside = (1.0 - grey) / max(top - grey, 0.000001); }
    if (low < 0.0) { inside = min(inside, grey / max(grey - low, 0.000001)); }
    r = enc(clamp(grey + (lr - grey) * inside, 0.0, 1.0));
    g = enc(clamp(grey + (lg - grey) * inside, 0.0, 1.0));
    b = enc(clamp(grey + (lb - grey) * inside, 0.0, 1.0));
  }
  if (grain > 0.0) {
    float shade = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    float dust = speck * grain * (0.06 + 0.5 * shade * (1.0 - shade));
    r = r + dust;
    g = g + dust;
    b = b + dust;
  }
  r = clamp(r, 0.0, 1.0);
  g = clamp(g, 0.0, 1.0);
  b = clamp(b, 0.0, 1.0);
`;

/**
 * Settings a mask can change, in the order both renderers pack them. Where masks fade out or overlap their
 * settings add up. So turnA and turnB move colours in a straight line to where a change of hue takes them, and
 * dyed, dyeA, dyeB and dyeL to a new colour, rather than through every hue in between.
 */
export const RECOLOUR = 14; // The first of those that change a colour for another.
export const LOCAL = ['ev', 'con', 'hil', 'sha', 'whi', 'bla', 'tem', 'tin', 'vib', 'sat', 'cla', 'deh', 'tex', 'sharpen', 'turnA', 'turnB', 'dyed', 'dyeA', 'dyeB', 'dyeL'];
export const SHAPE = ['cropX', 'cropY', 'cropW', 'cropH', 'frameW', 'frameH', 'fit', 'cosA', 'sinA', 'tiltH', 'tiltV', 'lens', 'flip', 'flop', 'turn'];
export const GLOBAL = ['noise', 'air', 'vignette', 'curved', 'coloured', 'mono', 'balance', 'darkA', 'darkB', 'darkL', 'midA', 'midB', 'midL', 'brightA', 'brightB', 'brightL', 'grain'];
export const MAX_MASKS = 8;
/** Numbers each mask is described with: its kind, six for its shape, inverted, strength, and whether to look past its edge. */
export const MASK_SIZE = 10;
/**
 * Fuzz and soft edges just outside a selection still have its old colour, and would leave a rim of it. So a new
 * colour reaches past the edge wherever a pixel is more like what is just inside than what is beyond. See fringe().
 * These rings of eight around the pixel tell, as shares of the long edge. The new colour reaches out from the first
 * two, though from the second only where the old one is vivid, as greys are everywhere. The last two show what is beyond.
 */
const RINGS = [0.0028, 0.0065, 0.012];
const RIM = RINGS.flatMap((out, ring) => Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4) * out, Math.sin((i * Math.PI) / 4) * out, [0, 0.3, 1][ring]]));
/** The furthest the new colour reaches. */
export const REACH = RINGS[1];

// --- The live preview ------------------------------------------------------------------------

/**
 * The shader. The live preview samples the original at any zoom. With `exact` it paints a finished file:
 * Studio has already framed the photo, and every pixel is read as it is, a strip of rows at a time.
 */
export function glsl(exact = false) {
  return `#version 300 es
precision highp float;
precision highp sampler2DArray;
precision highp usampler2D;
uniform sampler2D photo, guide, medium, colours, curves, bands, specks;
${exact ? 'uniform usampler2D framed, softened;\nuniform vec2 whole;\nuniform float top, start;' : ''}
uniform sampler2DArray rasters;
uniform vec4 place;          // the picture on the canvas: left, top, width, height in pixels
uniform vec2 aspect;         // original width and height over its long edge
uniform float canvasH, spread, split, showClipping, tint, tintMask, onlyMask;
uniform float ${[...SHAPE, ...GLOBAL].join(', ')};
uniform float settings[${LOCAL.length}];
uniform int maskCount;
uniform float maskShape[${MAX_MASKS * MASK_SIZE}];
uniform float maskSettings[${MAX_MASKS * LOCAL.length}];
out vec4 colour;
float dec(float x) { return x <= 0.04045 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4); }
float enc(float x) { return x <= 0.0031308 ? x * 12.92 : 1.055 * pow(x, 1.0 / 2.4) - 0.055; }
float cbrt(float x) { return sign(x) * pow(abs(x), 1.0 / 3.0); }
float unroll(float x) { float z = clamp(x, 0.0, 1.0) * 0.97; return z / pow(1.0 - pow(z, 2.5), 0.4); }
float roll(float x) { return x / pow(1.0 + pow(x, 2.5), 0.4) / 0.97; }
vec4 row(sampler2D t, float x) { return texture(t, vec2((x * 1023.0 + 0.5) / 1024.0, 0.5)); }
float curveR(float x) { return row(curves, x).r; }
float curveG(float x) { return row(curves, x).g; }
float curveB(float x) { return row(curves, x).b; }
float bandHue(float x) { return row(bands, x).r; }
float bandChroma(float x) { return row(bands, x).g; }
float bandLight(float x) { return row(bands, x).b; }
${FUNCTIONS}
vec3 rims[${RIM.length}] = vec3[](${RIM.map((p) => `vec3(${p.map((n) => n.toFixed(6)).join(', ')})`).join(', ')});
void main() {
  ${exact ? `
  ivec2 cell = ivec2(gl_FragCoord.xy);
  float u = gl_FragCoord.x / whole.x;
  float v = (gl_FragCoord.y + start) / whole.y;
  ${GEOMETRY}
  vec2 s = vec2(sx, sy);
  vec3 px3 = vec3(texelFetch(framed, cell, 0).rgb) / top;
  float r = px3.r, g = px3.g, b = px3.b;
  vec3 soft = spread > 0.0 ? vec3(texelFetch(softened, cell, 0).rgb) / top : px3;` : `
  vec2 at = vec2(gl_FragCoord.x, canvasH - gl_FragCoord.y);
  float u = (at.x - place.x) / place.z;
  float v = (at.y - place.y) / place.w;
  ${GEOMETRY}
  vec2 s = vec2(sx, sy);
  vec2 dx = dFdx(s), dy = dFdy(s);
  if (u < 0.0 || v < 0.0 || u > 1.0 || v > 1.0) { colour = vec4(0.0); return; }
  vec3 px3 = textureGrad(photo, s, dx, dy).rgb;
  float r = px3.r, g = px3.g, b = px3.b;
  if (u < split) { colour = vec4(px3, 1.0); return; }
  vec3 soft = px3;
  if (spread > 0.0) {
    vec3 sum = vec3(0.0);
    float total = 0.0;
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
      float w = exp(-0.5 * float(i * i + j * j));
      sum += w * textureGrad(photo, s + vec2(float(i), float(j)) * spread / aspect, dx, dy).rgb;
      total += w;
    }
    soft = sum / total;
  }`}
  float nr = soft.r, ng = soft.g, nb = soft.b;
  vec4 local = texture(guide, s);
  float guideA = local.r, guideB = local.g, hazeA = local.b, hazeB = local.a;
  float mid = texture(medium, s).r;
  float speck = texture(specks, s * aspect * 6.0).r;
  vec2 rim = (vec2(u, v) - 0.5) * 1.41421356;
  float edge = smoothstep(0.35, 1.05, length(rim));
  float set[${LOCAL.length}] = settings;
  float px = sx * aspect.x, py = sy * aspect.y;
  float lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  float shown = 0.0;
  for (int k = 0; k < maskCount; k++) {
    int o = k * ${MASK_SIZE};
    float m = coverage(maskShape[o], px, py, maskShape[o + 1], maskShape[o + 2], maskShape[o + 3], maskShape[o + 4],
      maskShape[o + 5], maskShape[o + 6], texture(rasters, vec3(s, float(k))).r, lum, r - lum, b - lum);
    if (maskShape[o + 7] > 0.5) m = 1.0 - m;
    if (float(k) == tintMask) shown = m;
    float n = m;
    if (m < 1.0 && maskShape[o + 9] > 0.5) {
      vec4 within = vec4(0.0), beyond = vec4(0.0);
      float close = 0.0, far = 0.0;
      for (int i = 0; i < ${RIM.length}; i++) {
        vec2 there = s + rims[i].xy / aspect;
        float inside = textureLod(rasters, vec3(there, float(k)), 0.0).r;
        if (maskShape[o + 7] > 0.5) inside = 1.0 - inside;
        if (i < 8) close = max(close, inside);
        else if (i < 16) far = max(far, inside);
        vec4 c = vec4(textureLod(colours, there, 0.0).rgb, 1.0);
        within += c * inside;
        beyond += c * (1.0 - inside) * rims[i].z;
      }
      if (max(close, far) > 0.02 && beyond.a > 0.02) {
        within /= within.a;
        beyond /= beyond.a;
        n = max(n, fringe(r, g, b, within.r, within.g, within.b, beyond.r, beyond.g, beyond.b, close, far));
      }
    }
    m *= maskShape[o + 8];
    n *= maskShape[o + 8];
    for (int i = 0; i < ${LOCAL.length}; i++) set[i] += (i < ${RECOLOUR} ? m : n) * maskSettings[k * ${LOCAL.length} + i];
  }
  ${LOCAL.map((name, i) => `float ${name} = set[${i}];`).join(' ')}
  ${PIXEL}
  vec3 done = vec3(r, g, b);
  if (showClipping > 0.5) {
    if (min(r, min(g, b)) >= 0.988) done = vec3(1.0, 0.18, 0.2);
    else if (max(r, max(g, b)) <= 0.012) done = vec3(0.2, 0.45, 1.0);
  }
  done = mix(done, vec3(1.0, 0.24, 0.32), shown * tint);
  if (onlyMask > 0.5) done = vec3(shown);
  colour = vec4(done, 1.0);
}`;
}

// --- Exports and gallery photos --------------------------------------------------------------

const js = (text) =>
  text
    .replace(/float (\w+)\(([^)]*)\) \{/g, (_, name, args) => `function ${name}(${args.replaceAll('float ', '')}) {`)
    .replaceAll('float ', 'let ');

/** A lookup table over 0–1, read with linear interpolation. */
function table(fn, size = 8192) {
  const values = Float64Array.from({ length: size + 2 }, (_, i) => fn(Math.min(1, i / size)));
  return (x) => {
    const at = (x < 0 ? 0 : x > 1 ? 1 : x) * size;
    const i = at | 0;
    return values[i] + (values[i + 1] - values[i]) * (at - i);
  };
}
const encode = (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
const squeeze = (x) => x / (1 + x ** 2.5) ** 0.4 / 0.97;
const encRoot = table((t) => encode(t * t));
const rollPart = table((t) => (t >= 1 ? 1 / 0.97 : squeeze(t / (1 - t))));
const maths = {
  dec: table((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)),
  enc: (x) => encRoot(Math.sqrt(x)),
  unroll: table((x) => (x * 0.97) / (1 - (x * 0.97) ** 2.5) ** 0.4),
  roll: (x) => rollPart(x / (1 + x)),
  clamp: (x, a, b) => (x < a ? a : x > b ? b : x),
  mix: (a, b, t) => a + (b - a) * t,
  smoothstep: (a, b, x) => {
    const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
    return t * t * (3 - 2 * t);
  },
  exp2: (x) => 2 ** x,
  atan: Math.atan2,
  ...Object.fromEntries(['min', 'max', 'sqrt', 'sin', 'cos', 'cbrt', 'pow'].map((k) => [k, Math[k]])),
};
const names = Object.keys(maths);
const build = (args, body) => new Function('maths', `const { ${names.join(', ')} } = maths; return function (${args}) { ${body} };`)(maths);

/** (shape, u, v) → [sx, sy] in the original. */
export const locate = build('shape, u, v', `const { ${SHAPE.join(', ')} } = shape; ${js(GEOMETRY)} return [sx, sy];`);
/** How light a colour of this lightness (0–1) becomes. White stays white, and the order of tones stays the same. */
export const lifted = build('light, by', `${js(FUNCTIONS)} return lifted(light, by);`);

/**
 * Paints rows [from, to) of framed RGB pixels into `out`, which may be the same buffer. The first of them
 * sits at row `start` of the picture. Both buffers hold 0–`top` and 0–`full`: 255, or 65535 for 16-bit. `job`
 * has the shape and settings from develop.js plus readers for the maps the shader reads as textures.
 */
export const paint = build(
  'data, out, width, height, from, to, start, job',
  `
  const { shape, values, softened, guide, medium, colours, specks, masks, aspect, top: scale, full } = job;
  const { curveR, curveG, curveB, bandHue, bandChroma, bandLight } = job.tables;
  const { ${SHAPE.join(', ')} } = shape;
  const { ${GLOBAL.join(', ')} } = values;
  ${js(FUNCTIONS)}
  const settings = values.settings;
  const set = new Float64Array(${LOCAL.length});
  const local = [0, 0, 0, 0];
  const rims = ${JSON.stringify(RIM)};
  const insides = new Float64Array(rims.length);
  const there = [0, 0, 0];
  for (let row = from; row < to; row++) for (let column = 0; column < width; column++) {
    const at = (row * width + column) * 3;
    const u = (column + 0.5) / width, v = (row - from + start + 0.5) / height;
    ${js(GEOMETRY)}
    let r = data[at] / scale, g = data[at + 1] / scale, b = data[at + 2] / scale;
    let nr = r, ng = g, nb = b;
    if (softened) { nr = softened[at] / scale; ng = softened[at + 1] / scale; nb = softened[at + 2] / scale; }
    guide(sx, sy, local);
    const guideA = local[0], guideB = local[1], hazeA = local[2], hazeB = local[3];
    const mid = medium(sx, sy);
    const px = sx * aspect[0], py = sy * aspect[1];
    const speck = grain > 0 ? specks(px * 6, py * 6) : 0;
    const rx = (u - 0.5) * 1.41421356, ry = (v - 0.5) * 1.41421356;
    const edge = smoothstep(0.35, 1.05, sqrt(rx * rx + ry * ry));
    set.set(settings);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    for (const mask of masks) {
      const q = mask.shape;
      let m = coverage(q[0], px, py, q[1], q[2], q[3], q[4], q[5], q[6], mask.raster ? mask.raster(sx, sy) : 0, lum, r - lum, b - lum);
      if (q[7] > 0.5) m = 1 - m;
      let n = m;
      if (m < 1 && q[9] > 0.5 && mask.beside(sx, sy)) {
        let close = 0, far = 0;
        for (let i = 0; i < rims.length; i++) {
          const inside = mask.raster(sx + rims[i][0] / aspect[0], sy + rims[i][1] / aspect[1]);
          insides[i] = q[7] > 0.5 ? 1 - inside : inside;
          if (i < 8) close = max(close, insides[i]);
          else if (i < 16) far = max(far, insides[i]);
        }
        if (max(close, far) > 0.02) {
          let r1 = 0, g1 = 0, b1 = 0, within = 0, r0 = 0, g0 = 0, b0 = 0, beyond = 0;
          for (let i = 0; i < rims.length; i++) {
            colours(sx + rims[i][0] / aspect[0], sy + rims[i][1] / aspect[1], there);
            const inside = insides[i], outside = (1 - inside) * rims[i][2];
            r1 += there[0] * inside; g1 += there[1] * inside; b1 += there[2] * inside; within += inside;
            r0 += there[0] * outside; g0 += there[1] * outside; b0 += there[2] * outside; beyond += outside;
          }
          if (beyond > 0.02) n = max(n, fringe(r, g, b, r1 / within, g1 / within, b1 / within, r0 / beyond, g0 / beyond, b0 / beyond, close, far));
        }
      }
      if (m > 0) for (let i = 0; i < ${RECOLOUR}; i++) set[i] += m * q[8] * mask.settings[i];
      if (n > 0) for (let i = ${RECOLOUR}; i < ${LOCAL.length}; i++) set[i] += n * q[8] * mask.settings[i];
    }
    ${LOCAL.map((name, i) => `const ${name} = set[${i}];`).join(' ')}
    ${js(PIXEL)}
    out[at] = r * full + 0.5;
    out[at + 1] = g * full + 0.5;
    out[at + 2] = b * full + 0.5;
  }`
);
