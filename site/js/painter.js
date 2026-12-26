// Draws roads, stops and buses with WebGL 2. Positions arrive in metres; the camera and the
// colours of time live in the shaders, so moving the map costs nothing and a new departure costs one texture.

const WIDE = 128; // Stops and roads are read from textures this many texels wide.

const COMMON = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 size;     // CSS pixels.
uniform vec3 camera;   // Centre in metres, pixels per metre.
uniform vec2 centre;   // Where on screen the camera points.
const int WIDE = ${WIDE};
ivec2 cell(int i) { return ivec2(i % WIDE, i / WIDE); }
vec2 project(vec2 metres) { return centre + (metres - camera.xy) * camera.z * vec2(1., -1.); }
vec4 place(vec2 p, float depth) { return vec4(p.x / size.x * 2. - 1., 1. - p.y / size.y * 2., depth, 1.); }
`;

const LIGHT = `
uniform vec3 ramp[6];
uniform float breaks[5];  // Minutes at which the colour changes.
uniform float clock;      // Light has travelled this far.
uniform float limit;      // Past this, it is dim.
uniform float before;     // How much of the previous light is left, and how far it had travelled.
uniform float clockBefore;
uniform float dim;        // While one journey is on show, everything else steps back.
uniform vec3 ground, road, tip;
uniform vec4 words[6];    // Where there is text the map steps back: left, top, right, bottom.
uniform vec2 size_; uniform float ratio;
vec3 colour(float t) {
  vec3 c = ramp[0];
  for (int i = 0; i < 5; i++) c = mix(c, ramp[i + 1], smoothstep(breaks[i] - .25, breaks[i] + .25, t));
  return c;
}
float hush() {
  vec2 p = vec2(gl_FragCoord.x / ratio, size_.y - gl_FragCoord.y / ratio);
  float least = 1.;
  for (int i = 0; i < 6; i++) {
    if (words[i].z <= words[i].x) continue;
    vec2 d = max(max(words[i].xy - p, p - words[i].zw), 0.);
    least = min(least, smoothstep(0., 56., length(d)));
  }
  return least;
}
`;

const ROAD_VERTEX = `${COMMON}
layout(location = 0) in uvec4 ends;   // From stop, to stop, piece of road.
layout(location = 1) in vec4 line;    // Metres.
layout(location = 2) in vec2 along;   // How far along the piece, 0 to 1.
layout(location = 3) in vec3 hue;     // Of the line, when a journey shows them.
uniform sampler2D stops, times;
uniform float clock, clockBefore, before, thin, thick;
uniform int kind;
uniform float fade;                   // Trails: seconds to fade.
uniform float bare;                   // 1: unlit roads are gone.
flat out vec4 when; out float part; out float side; flat out float wide; flat out vec3 tint; out vec3 round;
void main() {
  vec4 a = texelFetch(stops, cell(int(ends.x)), 0), b = texelFetch(stops, cell(int(ends.y)), 0);
  when = texelFetch(times, cell(int(ends.z)), 0);
  tint = hue;
  bool lit = kind >= 2 || (kind == 1 ? clock - when.x < fade * 5. : (min(when.x, when.y) <= clock || (before > 0. && min(when.z, when.w) <= clockBefore)));
  float t = float(gl_VertexID & 1);
  side = float(gl_VertexID >> 1) * 2. - 1.;
  part = mix(along.x, along.y, t);
  if (!lit && bare > .99) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec2 p = project(line.xy + mix(a.zw, b.zw, along.x));
  vec2 q = project(line.zw + mix(a.zw, b.zw, along.y));
  vec2 way = q - p;
  float far = length(way);
  way = far > .001 ? way / far : vec2(1., 0.);
  wide = lit ? thick : thin;
  vec2 corner = mix(p, q, t) + vec2(-way.y, way.x) * side * wide + way * (t * 2. - 1.) * wide * .6;
  if (kind >= 2) {
    // A journey is thick enough for its bends to be seen: round ones, with a pixel to spare for the edge.
    float out_ = wide + 1.;
    corner = mix(p, q, t) + vec2(-way.y, way.x) * side * out_ + way * (t * 2. - 1.) * out_;
    round = vec3(side * out_, mix(-out_, far + out_, t), far);
  }
  float depth = .98;
  if (lit) depth = kind == 1 ? .5 + clamp((clock - when.x) / (fade * 4.), 0., 1.) * .4 : (min(when.x, when.y) <= clock ? clamp(when.x / 600., 0., .8) : .9);
  gl_Position = place(corner, depth);
}`;

const ROAD_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
${LIGHT}
uniform float thin; uniform int kind; uniform float fade; uniform float bare;
flat in vec4 when; in float part; in float side; flat in float wide; flat in vec3 tint; in vec3 round;
out vec4 paint;
void main() {
  if (kind >= 2) {
    float a = clamp((wide - length(vec2(round.x, round.y - clamp(round.y, 0., round.z)))) * ratio + .5, 0., 1.);
    paint = vec4(mix(ground, kind == 3 ? tint : tip, hush()) * a, a);
    return;
  }
  vec3 c = road;
  bool lit = false;
  float t = mix(when.x, when.y, part);
  if (kind == 1) {
    // Trails: the light a bus leaves behind, on top of what is left of the ones before.
    float heat = clock >= t ? exp((t - clock) / fade) : 0.;
    heat = max(heat, when.z * exp((when.x - clock) / fade));
    lit = heat > .02;
    c = mix(road, ramp[0], heat);
  } else if (t <= clock) {
    lit = true;
    c = mix(tip, colour(t), smoothstep(0., 2.2, clock - t));
    c = mix(c, road, max(dim, t > limit ? .72 : 0.));
  } else if (before > 0. && mix(when.z, when.w, part) <= clockBefore) {
    lit = true;
    c = mix(road, colour(mix(when.z, when.w, part)), before);
  }
  if (!lit && (bare > .99 || abs(side) * wide > thin)) discard;
  if (!lit) c = mix(c, ground, bare);
  paint = vec4(mix(ground, c, hush()), 1.);
}`;

const STOP_VERTEX = `${COMMON}
layout(location = 0) in float weight;
layout(location = 1) in vec2 minutes;   // Now, and in the light before.
uniform sampler2D stops;
uniform float clock, clockBefore, before, dot_, pixels, bare;
uniform float grown;                    // The opening: the network grows out of the square, in metres.
out vec2 when; flat out float radius; flat out float edge;
void main() {
  when = minutes;
  vec4 at = texelFetch(stops, cell(gl_VertexID), 0);
  vec2 p = project(at.xy);
  bool lit = minutes.x <= clock;
  float r = dot_ * weight;
  float pop = lit ? 1.3 + .9 * exp(-(clock - minutes.x) * .45) : 1.;
  if (!lit) r *= 1. - bare;
  r *= pop * smoothstep(0., 1500., grown - length(at.xy - at.zw));
  edge = r > 2.6 ? 1.2 : 0.;
  radius = r + edge;
  gl_Position = place(p, lit ? .2 : .95);
  if (r < .05) gl_Position = vec4(2., 2., 2., 1.);
  gl_PointSize = (radius + 1.) * 2. * pixels;
}`;

const STOP_FRAGMENT = `#version 300 es
precision highp float;
${LIGHT}
uniform vec3 stop; uniform float pixels;
in vec2 when; flat in float radius; flat in float edge;
out vec4 paint;
void main() {
  float d = length(gl_PointCoord - .5) * 2. * (radius + 1.);
  float a = clamp((radius - d) * pixels + .5, 0., 1.);
  if (a <= 0.) discard;
  vec3 c = stop;
  if (when.x <= clock) c = mix(colour(when.x), ground, max(dim * .8, when.x > limit ? .62 : 0.));
  else if (before > 0. && when.y <= clockBefore) c = mix(stop, colour(when.y), before);
  c = mix(ground, c, clamp((radius - edge - d) * pixels + .5, 0., 1.));
  a *= hush();
  paint = vec4(c * a, a);
}`;

const MARK_VERTEX = `${COMMON}
layout(location = 0) in vec4 mark;   // Metres, radius in pixels, thickness of the ring around it.
layout(location = 1) in vec3 fill;
uniform float pixels;
out vec3 inside; flat out vec2 shape;
void main() {
  vec2 p = project(mark.xy);
  inside = fill;
  shape = mark.zw;
  gl_Position = place(p, 0.);
  gl_PointSize = (shape.x + shape.y + 1.) * 2. * pixels;
}`;

const MARK_FRAGMENT = `#version 300 es
precision highp float;
${LIGHT}
uniform float pixels; uniform vec3 ring;
in vec3 inside; flat in vec2 shape;
out vec4 paint;
void main() {
  float d = length(gl_PointCoord - .5) * 2. * (shape.x + shape.y + 1.);
  float a = clamp((shape.x + shape.y - d) * pixels + .5, 0., 1.);
  a *= hush();
  vec3 c = mix(ring, inside, clamp((shape.x - d) * pixels + .5, 0., 1.));
  paint = vec4(c * a, a);
}`;

export const MARK = 7; // Numbers for each mark: x, y, radius, ring, r, g, b.

export function makePainter(canvas, { stops, links, weight }) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' });
  if (!gl) return null;
  const count = stops.count;
  const tall = (n) => Math.ceil(n / WIDE);
  const places = new Float32Array(WIDE * tall(count) * 4);
  const times = new Float32Array(WIDE * tall(links.count) * 4);
  const minutes = new Float32Array(count * 2);
  let made, ratio = 1, width = 1, height = 1;
  let journey = [], hues = null, pathBits = 0;
  let newPlaces = true, newTimes = true, newMinutes = true;

  function program(vertex, fragment) {
    const it = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(it, shader);
    }
    gl.linkProgram(it);
    if (!gl.getProgramParameter(it, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(it));
    const uniform = {};
    for (let i = 0; i < gl.getProgramParameter(it, gl.ACTIVE_UNIFORMS); i++) {
      const { name, type, size } = gl.getActiveUniform(it, i);
      uniform[name.replace('[0]', '')] = { at: gl.getUniformLocation(it, name), type, size };
    }
    return { it, uniform };
  }

  function set(uniform, values) {
    for (const name in values) {
      const it = uniform[name];
      if (!it) continue;
      const value = values[name];
      if (it.type === gl.FLOAT) it.size > 1 ? gl.uniform1fv(it.at, value) : gl.uniform1f(it.at, value);
      else if (it.type === gl.FLOAT_VEC2) gl.uniform2fv(it.at, value);
      else if (it.type === gl.FLOAT_VEC3) gl.uniform3fv(it.at, value);
      else if (it.type === gl.FLOAT_VEC4) gl.uniform4fv(it.at, value);
      else gl.uniform1i(it.at, value);
    }
  }

  function texture(rows) {
    const it = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, it);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, WIDE, rows);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return it;
  }

  function buffer(data, use = gl.STATIC_DRAW) {
    const it = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, it);
    gl.bufferData(gl.ARRAY_BUFFER, data, use);
    return it;
  }

  const attribute = (at, size, type, stride, offset, whole) => {
    gl.enableVertexAttribArray(at);
    if (whole) gl.vertexAttribIPointer(at, size, type, stride, offset);
    else gl.vertexAttribPointer(at, size, type, false, stride, offset);
  };

  function setUp() {
    made = { road: program(ROAD_VERTEX, ROAD_FRAGMENT), stop: program(STOP_VERTEX, STOP_FRAGMENT), mark: program(MARK_VERTEX, MARK_FRAGMENT) };
    made.places = texture(tall(count));
    made.times = texture(tall(links.count));

    // One instance for each straight bit of road.
    const bits = links.points.length / 2 - links.count;
    const ends = new Uint16Array(bits * 4), line = new Float32Array(bits * 6);
    let n = 0;
    for (let i = 0; i < links.count; i++) {
      const first = links.first[i], last = links.first[i + 1] - 1;
      let long = 0;
      const gap = (k) => Math.hypot(links.points[k * 2 + 2] - links.points[k * 2], links.points[k * 2 + 3] - links.points[k * 2 + 1]);
      for (let k = first; k < last; k++) long += gap(k);
      let gone = 0;
      for (let k = first; k < last; k++, n++) {
        const next = gone + gap(k);
        ends.set([links.from[i], links.to[i], i], n * 4);
        line.set([links.points[k * 2], links.points[k * 2 + 1], links.points[k * 2 + 2], links.points[k * 2 + 3], long ? gone / long : 0, long ? next / long : 1], n * 6);
        gone = next;
      }
    }
    made.bits = n;
    made.ends = ends;
    made.line = line;
    made.firstBit = Uint32Array.from({ length: links.count + 1 }, (_, i) => links.first[i] - i);
    made.roads = gl.createVertexArray();
    gl.bindVertexArray(made.roads);
    buffer(ends);
    attribute(0, 4, gl.UNSIGNED_SHORT, 8, 0, true);
    gl.vertexAttribDivisor(0, 1);
    buffer(line);
    attribute(1, 4, gl.FLOAT, 24, 0);
    attribute(2, 2, gl.FLOAT, 24, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.vertexAttribDivisor(2, 1);

    made.path = gl.createVertexArray();
    gl.bindVertexArray(made.path);
    made.pathEnds = buffer(0, gl.DYNAMIC_DRAW);
    attribute(0, 4, gl.UNSIGNED_SHORT, 8, 0, true);
    made.pathLine = buffer(0, gl.DYNAMIC_DRAW);
    attribute(1, 4, gl.FLOAT, 24, 0);
    attribute(2, 2, gl.FLOAT, 24, 16);
    made.pathHues = buffer(0, gl.DYNAMIC_DRAW);
    attribute(3, 3, gl.FLOAT, 0, 0);
    for (const at of [0, 1, 2, 3]) gl.vertexAttribDivisor(at, 1);

    made.dots = gl.createVertexArray();
    gl.bindVertexArray(made.dots);
    buffer(weight);
    attribute(0, 1, gl.FLOAT, 0, 0);
    made.minutes = buffer(minutes, gl.DYNAMIC_DRAW);
    attribute(1, 2, gl.FLOAT, 0, 0);

    made.marks = gl.createVertexArray();
    gl.bindVertexArray(made.marks);
    made.markBuffer = buffer(0, gl.DYNAMIC_DRAW);
    attribute(0, 4, gl.FLOAT, MARK * 4, 0);
    attribute(1, 3, gl.FLOAT, MARK * 4, 16);
    gl.bindVertexArray(null);

    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthFunc(gl.LEQUAL);
    newPlaces = newTimes = newMinutes = true;
    layPath();
  }

  /** The roads of the journey on show, to draw again on top. */
  function layPath() {
    const ends = [], line = [], paint = [];
    for (const [i, link] of journey.entries()) {
      const [a, b] = [made.firstBit[link], made.firstBit[link + 1]];
      for (let bit = a; bit < b; bit++) paint.push(...(hues?.[i] ?? [0, 0, 0]));
      ends.push(...made.ends.subarray(a * 4, b * 4));
      line.push(...made.line.subarray(a * 6, b * 6));
    }
    pathBits = ends.length / 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, made.pathEnds);
    gl.bufferData(gl.ARRAY_BUFFER, Uint16Array.from(ends), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, made.pathLine);
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from(line), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, made.pathHues);
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from(paint), gl.DYNAMIC_DRAW);
  }
  setUp();
  canvas.addEventListener('webglcontextlost', (event) => event.preventDefault());
  canvas.addEventListener('webglcontextrestored', setUp);

  function upload(it, rows, data) {
    gl.bindTexture(gl.TEXTURE_2D, it);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, WIDE, rows, gl.RGBA, gl.FLOAT, data);
  }

  return {
    places, // For each stop: where it is now, and how far that is from where it really is.
    times, // For each road: when the light enters and leaves it, now and before.
    minutes,
    changed(what) {
      if (what === 'places') newPlaces = true;
      if (what === 'times') newTimes = true;
      if (what === 'minutes') newMinutes = true;
    },
    /** `colours`: one for each piece of road, or none for a journey all of one colour. */
    path(list, colours = null) {
      journey = list;
      hues = colours;
      layPath();
    },
    resize(w, h, most = 2) {
      ratio = Math.min(window.devicePixelRatio || 1, most);
      width = w;
      height = h;
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    },
    get ratio() {
      return ratio;
    },
    /** `view` holds one value for each uniform of the shaders. */
    draw(view, marks, markCount) {
      if (gl.isContextLost()) return;
      if (newPlaces) upload(made.places, tall(count), places);
      if (newTimes) upload(made.times, tall(links.count), times);
      if (newMinutes) {
        gl.bindBuffer(gl.ARRAY_BUFFER, made.minutes);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, minutes);
      }
      newPlaces = newTimes = newMinutes = false;
      const shared = { ...view, size: [width, height], size_: [width, height], ratio, pixels: ratio, stops: 0, times: 1 };
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(...view.ground, 1);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, made.times);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, made.places);

      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.useProgram(made.road.it);
      set(made.road.uniform, shared);
      gl.bindVertexArray(made.roads);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, made.bits);

      // Dots go over the roads, and lit ones over the others.
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      if (view.dot_ > 0) {
        gl.useProgram(made.stop.it);
        set(made.stop.uniform, shared);
        gl.bindVertexArray(made.dots);
        gl.drawArrays(gl.POINTS, 0, count);
      }
      gl.disable(gl.DEPTH_TEST);
      if (pathBits) {
        gl.useProgram(made.road.it);
        gl.bindVertexArray(made.path);
        // The colour of the line, inside an edge that stands out on any sky, inside a gap from the rest of the map.
        const coats = hues ? [[2, view.pathThick + 4.5, view.ground], [2, view.pathThick + 1.9, view.tip], [3, view.pathThick + 0.4, view.tip]] : [[2, view.pathThick, view.tip]];
        for (const [kind, thick, tip] of coats) {
          set(made.road.uniform, { kind, thick, tip });
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, pathBits);
        }
      }
      if (markCount) {
        gl.useProgram(made.mark.it);
        set(made.mark.uniform, shared);
        gl.bindVertexArray(made.marks);
        gl.bindBuffer(gl.ARRAY_BUFFER, made.markBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, marks.subarray(0, markCount * MARK), gl.DYNAMIC_DRAW);
        gl.drawArrays(gl.POINTS, 0, markCount);
      }
      gl.bindVertexArray(null);
    },
  };
}
