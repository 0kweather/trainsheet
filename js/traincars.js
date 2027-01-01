// Trains at their true length. Zoomed in until a train is longer on the map
// than its arrow, the arrow stretches into the train: a ribbon along the
// track behind its reported position, then, as the cars get room, a block for
// each car, as long as that car is (consist.js), the train's two ends rounded.
// Trains whose cars or track aren't known stay arrows.
//
// Two trains on one stretch of track are drawn on one line, so where they
// run alongside each other they make room: each keeps to its own side by
// direction (the right, or the left where trains run on the left), in a lane
// of its own, and only its cars that have a train beside them step aside.
// Where more stand together than there's room for, the least important fold
// into a count ("+4") until the map is zoomed in.
//
// Drawn on a canvas that MapLibre lays into the map as a layer of its own, in
// step with every frame of a pan or zoom.

const WORLD_M = 40075016.7; // the world's width in Web Mercator meters
const ARROW_PX = [30, 46];  // a train this long starts to stretch, and is all cars
const OWN_PX = 26;          // and from this long it's drawn here, arrow and all
const EDGE_M = 60;          // how far from track a train's position may be
// Where trains keep left on double track.
const KEEP_LEFT = new Set(["GB", "IE", "AU", "NZ", "IN", "FR", "BE", "IT", "CH", "SE", "PT", "IL", "ID", "TH", "MY", "CN", "AR", "MA"]);

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => {
  const u = clamp((v - a) / (b - a), 0, 1);
  return u * u * (3 - 2 * u);
};
const byZoom = (stops, z) => {
  for (let i = 1; i < stops.length; i++) {
    const [a, x] = stops[i - 1], [b, y] = stops[i];
    if (z <= b) return x + (y - x) * clamp((z - a) / (b - a), 0, 1);
  }
  return stops[stops.length - 1][1];
};
const PILL_W = [[13, 4.5], [14, 6], [15, 7.5], [16, 9.5], [17, 13]];         // a car's width
const EDGE = [[14, 1.3], [16, 1.7], [17, 2.1]];                              // the white around a train, and between its cars
const ROOM = [[13.5, 34], [15, 56], [15.8, 76], [16.1, 130], [17, 260]];     // how wide a group of trains may stand
const shade = (hex, k) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("")}`;

const mercator = ([lon, lat]) => {
  const s = Math.sin((clamp(lat, -85, 85) * Math.PI) / 180);
  return [((lon + 180) / 360) * WORLD_M, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD_M];
};
const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

// A train's body in Mercator meters, nose first: the points where each car
// starts and ends, and each car's middle (2n + 1 of them).
function bodyPoints(coords, cars, scale) {
  const p = coords.map(mercator), out = [p[0]];
  let i = 1, a = p[0];
  const forward = (d) => {
    while (i < p.length) {
      const seg = len(a, p[i]);
      if (seg >= d) {
        const u = seg ? d / seg : 0;
        a = [a[0] + (p[i][0] - a[0]) * u, a[1] + (p[i][1] - a[1]) * u];
        return a;
      }
      d -= seg;
      a = p[i++];
    }
    // Past the end of the track drawn: straight on.
    const e = p[p.length - 1], b = p.findLast((q) => len(q, e) > 1) || [e[0], e[1] - 1], l = len(b, e);
    a = [a[0] + ((e[0] - b[0]) / l) * d, a[1] + ((e[1] - b[1]) / l) * d];
    return a;
  };
  for (const c of cars) out.push(forward((c.m * scale) / 2), forward((c.m * scale) / 2));
  return out;
}

// host: {
//   map, rail(): the RailIndex, list(): the trains shown,
//   place(t): { lon, lat, bearing }, cars(t): [{ m, power }] or null,
//   look(t): { color, plate (or null for none), rank, country, faded, selected, pinned },
//   station(lon, lat, t): whether a station of the train's railroad is there,
//   ink(): the map's text color and its opposite, changed(): owned trains changed }
export class TrainCars {
  constructor(host) {
    Object.assign(this, { host, own: new Set(), kept: new Map(), drawn: [], more: [], bodies: new Map() });
    this.canvas = document.createElement("canvas");
    this.g = this.canvas.getContext("2d");
    this.still = matchMedia("(prefers-reduced-motion: reduce)");
  }

  // The MapLibre layer.
  layer(id) {
    const self = this;
    let program, buffer, texture, at;
    return {
      id, type: "custom", renderingMode: "2d",
      onAdd(map, gl) {
        const shader = (type, src) => {
          const s = gl.createShader(type);
          gl.shaderSource(s, src);
          gl.compileShader(s);
          return s;
        };
        program = gl.createProgram();
        gl.attachShader(program, shader(gl.VERTEX_SHADER, "attribute vec4 p; varying vec2 uv; void main() { uv = p.zw; gl_Position = vec4(p.xy, 0.0, 1.0); }"));
        gl.attachShader(program, shader(gl.FRAGMENT_SHADER, "precision mediump float; varying vec2 uv; uniform sampler2D t; void main() { gl_FragColor = texture2D(t, uv); }"));
        gl.linkProgram(program);
        at = gl.getAttribLocation(program, "p");
        buffer = gl.createBuffer();
        texture = gl.createTexture();
      },
      onRemove(map, gl) {
        gl.deleteProgram(program);
        gl.deleteBuffer(buffer);
        gl.deleteTexture(texture);
      },
      render(gl) {
        const box = self.draw();
        if (!box) return;
        const { x, y, w, h, u, v, W, H } = box;
        const l = (x / W) * 2 - 1, r = ((x + w) / W) * 2 - 1, t = 1 - (y / H) * 2, b = 1 - ((y + h) / H) * 2;
        gl.useProgram(program);
        gl.bindVertexArray?.(null);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, self.canvas);
        for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
        for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
        gl.uniform1i(gl.getUniformLocation(program, "t"), 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([l, t, 0, 0, r, t, u, 0, l, b, 0, v, r, b, u, v]), gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 0, 0);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.STENCIL_TEST);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      },
    };
  }

  // The cars behind a train's position, or null where it can't be drawn as
  // cars. Kept until the train moves.
  body(t, pos, cars, scale) {
    const key = `${pos.lon},${pos.lat},${pos.bearing}`, had = this.bodies.get(t.id);
    const rail = this.host.rail();
    if (had && had.key === key && had.cars === cars && had.lines === rail.lines.length) return had.points;
    const s = rail.snap([pos.lon, pos.lat], EDGE_M, t.agency);
    let points = null;
    if (s) {
      const m = cars.reduce((sum, c) => sum + c.m, 0);
      const back = rail.trace(s, (pos.bearing + 180) % 360, m + 5, t.agency);
      let coords = back.coords;
      // A train about to leave a terminal is placed at the end of the track:
      // it stands ahead of that, along its platform, until it has pulled out.
      const short = m - back.m, end = coords[coords.length - 1];
      if (short > 1 && this.host.station(end[0], end[1], t)) {
        const ahead = rail.trace(s, pos.bearing, short, t.agency).coords;
        coords = ahead.reverse().concat(coords.slice(1));
      }
      points = bodyPoints(coords, cars, scale);
    }
    this.bodies.set(t.id, { key, cars, lines: rail.lines.length, points });
    return points;
  }

  // Which trains are drawn here, and where each of their cars is on screen.
  collect(z, S, W, H) {
    const { host } = this, map = host.map, out = [], own = new Set(), seen = new Set();
    if (z > 12.5 && host.rail()) {
      const c = map.getCenter(), at = map.project(c), o = mercator([c.lng, c.lat]);
      const toX = at.x - o[0] * S, toY = at.y - o[1] * S;
      for (const t of host.list()) {
        const pos = host.place(t), m0 = mercator([pos.lon, pos.lat]), x = m0[0] * S + toX, y = m0[1] * S + toY;
        const scale = 1 / Math.cos((pos.lat * Math.PI) / 180), far = 700 * scale * S;
        if (pos.bearing == null || x < -far || y < -far || x > W + far || y > H + far) continue;
        const cars = host.cars(t);
        if (!cars?.length) continue;
        const px = cars.reduce((sum, k) => sum + k.m, 0) * scale * S;
        if (px < OWN_PX) continue;
        const points = this.body(t, pos, cars, scale);
        if (!points) continue;
        const p = points.map((q) => [q[0] * S + toX, q[1] * S + toY]);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const q of p) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
        seen.add(t.id);
        own.add(t.id);
        out.push({ t, cars, p, px, box: [x0, y0, x1, y1], carPx: cars[cars.length - 1].m * scale * S, look: host.look(t) });
      }
    }
    if (own.size !== this.own.size || [...own].some((id) => !this.own.has(id))) {
      this.own = own;
      host.changed();
    }
    for (const id of this.bodies.keys()) if (!seen.has(id)) this.bodies.delete(id);
    for (const id of this.kept.keys()) if (!seen.has(id)) this.kept.delete(id);
    return out;
  }

  // How much of each point of a's body has b alongside it, 0 to 1: b's cars
  // on the same track, or on one drawn too close to it to tell apart. Tracks
  // that cross or part don't count.
  alongside(a, b, pitch, reach) {
    const m = reach + pitch;
    if (a.box[0] - m > b.box[2] || a.box[2] + m < b.box[0] || a.box[1] - m > b.box[3] || a.box[3] + m < b.box[1]) return null;
    const w = [], n = b.p.length;
    let any = false, side = 0, sides = 0, same = 0;
    for (let i = 0; i < a.p.length; i++) {
      const q = a.p[i];
      let best = Infinity, along = 0, across = 0, dx = 0, dy = 0;
      for (let j = 0; j < n - 1; j++) {
        const [x, y] = b.p[j], vx = b.p[j + 1][0] - x, vy = b.p[j + 1][1] - y, l = Math.hypot(vx, vy) || 1;
        const f = ((q[0] - x) * vx + (q[1] - y) * vy) / l, off = ((q[1] - y) * vx - (q[0] - x) * vy) / l;
        const e = f < 0 ? -f : f > l ? f - l : 0, d = e * e + off * off;
        if (d < best) { best = d; along = j === 0 && f < 0 ? -f : j === n - 2 && f > l ? f - l : 0; across = off; dx = vx / l; dy = vy / l; }
      }
      const h = a.p[Math.max(0, i - 1)], k = a.p[Math.min(a.p.length - 1, i + 1)], hl = len(h, k) || 1;
      const cos = ((k[0] - h[0]) * dx + (k[1] - h[1]) * dy) / hl;
      const v = (1 - smooth(0, reach, along)) * (1 - smooth(pitch, pitch * 2, Math.abs(across))) * smooth(0.75, 0.93, Math.abs(cos));
      w.push(v);
      if (v > 0) {
        any = true;
        side += across * v;
        sides += v;
        same += cos * v;
      }
    }
    // side: how far a sits to the right of b, seen in b's direction of travel
    // (b's body runs from its nose back, hence the sign); same: whether they
    // head the same way.
    return any ? { w, side: -side / sides, same: same >= 0 } : null;
  }

  // Lanes: groups of trains alongside one another, each train in its own.
  arrange(list, z, pitch, reach) {
    const near = new Map(list.map((a) => [a, new Map()]));
    for (const a of list) for (const b of list) {
      if (a === b) continue;
      const hit = this.alongside(a, b, pitch, reach);
      if (hit) near.get(a).set(b, hit);
    }
    const touch = (a, b) => near.get(a).has(b) || near.get(b).has(a);
    this.more = [];
    for (const a of list) Object.assign(a, { goal: 0, show: true, group: null, near: near.get(a) });
    for (const first of list) {
      if (first.group) continue;
      const group = [first];
      Object.assign(first, { group, flow: 1, off: 0 });
      // Each one's direction (flow) and place across the track (off), by the
      // train it was reached from.
      for (let i = 0; i < group.length; i++) {
        const a = group[i];
        for (const b of list) {
          if (b.group || !touch(a, b)) continue;
          const hit = near.get(b).get(a), back = near.get(a).get(b);
          const same = (hit || back).same;
          b.flow = same ? a.flow : -a.flow;
          b.off = a.off + (hit ? hit.side * a.flow : -back.side * b.flow);
          b.group = group;
          group.push(b);
        }
      }
      if (group.length === 1) continue;
      const left = KEEP_LEFT.has(first.look.country) ? -1 : 1;
      // Across the track from left to right, as the first train sees it:
      // trains on track drawn apart in that order, then by direction.
      const bucket = (a) => Math.round(a.off / pitch) * 2 + (a.flow * left > 0 ? 1 : 0);
      const lanesOf = (trains) => {
        const buckets = new Map();
        for (const a of [...trains].sort((p, q) => (p.t.id < q.t.id ? -1 : 1))) {
          const k = bucket(a);
          if (!buckets.has(k)) buckets.set(k, []);
          const lanes = buckets.get(k), free = lanes.find((l) => l.every((b) => !touch(a, b)));
          if (free) free.push(a);
          else lanes.push([a]);
        }
        // The first lane of each side is the one nearest the middle.
        return [...buckets.keys()].sort((p, q) => p - q).flatMap((k) => (k % 2 ? buckets.get(k) : buckets.get(k).reverse()));
      };
      const most = z > 16.8 ? Infinity : Math.max(3, Math.floor(byZoom(ROOM, z) / pitch));
      let shown = [...group].sort((a, b) => b.look.selected - a.look.selected || b.look.pinned - a.look.pinned || b.look.rank - a.look.rank || (a.t.id < b.t.id ? -1 : 1));
      let lanes = lanesOf(shown);
      while (lanes.length > most) {
        shown = shown.slice(0, -1);
        lanes = lanesOf(shown);
      }
      for (const a of group) a.show = shown.includes(a);
      lanes.forEach((lane, i) => { for (const a of lane) a.goal = (i - (lanes.length - 1) / 2) * pitch * a.flow; });
      if (shown.length < group.length) {
        const a = shown[0], mid = a.p.length >> 1, n = this.normal(a.p, mid), side = ((lanes.length / 2) * pitch + 17) * a.flow;
        this.more.push({ n: group.length - shown.length, x: a.p[mid][0] + n[0] * side, y: a.p[mid][1] + n[1] * side });
      }
    }
  }

  // The unit vector to the right of a train's direction at point i of it.
  normal(p, i) {
    const a = p[Math.min(p.length - 1, i + 1)], b = p[Math.max(0, i - 1)], l = len(a, b) || 1;
    return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
  }

  // Draws every train here and returns where on the map the canvas goes, or
  // null when there's nothing to draw.
  draw() {
    const { map } = this.host, z = map.getZoom(), { clientWidth: W, clientHeight: H } = map.getCanvas();
    const now = performance.now(), dt = Math.min(0.05, (now - (this.last ?? now)) / 1000 || 0.016);
    this.last = now;
    const list = this.collect(z, (512 * 2 ** z) / WORLD_M, W, H);
    this.drawn = list;
    this.w = byZoom(PILL_W, z);
    this.edge = byZoom(EDGE, z);
    this.arrange(list, z, this.w + 2 * this.edge + 0.2, 80);
    if (!list.length) return null;
    const g = this.g, ratio = map.getPixelRatio();
    g.font = '700 12px "Noto Sans", system-ui, sans-serif';
    // Only the part of the map the trains are in is drawn and uploaded.
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (const a of list) {
      const pad = 70 + (a.look.plate ? g.measureText(a.look.plate).width : 0);
      x0 = Math.min(x0, a.box[0] - pad); y0 = Math.min(y0, a.box[1] - pad);
      x1 = Math.max(x1, a.box[2] + pad); y1 = Math.max(y1, a.box[3] + pad);
    }
    for (const m of this.more) { x0 = Math.min(x0, m.x - 24); y0 = Math.min(y0, m.y - 18); x1 = Math.max(x1, m.x + 24); y1 = Math.max(y1, m.y + 18); }
    x0 = Math.floor(clamp(x0, 0, W)); y0 = Math.floor(clamp(y0, 0, H)); x1 = Math.ceil(clamp(x1, 0, W)); y1 = Math.ceil(clamp(y1, 0, H));
    const w = x1 - x0, h = y1 - y0, c = this.canvas;
    if (w < 1 || h < 1) return null;
    const cw = Math.ceil((w * ratio) / 256) * 256, ch = Math.ceil((h * ratio) / 256) * 256;
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cw, ch);
    g.setTransform(ratio, 0, 0, ratio, -x0 * ratio, -y0 * ratio);
    g.lineJoin = "round";
    this.ratio = ratio;

    let moving = false;
    const ease = this.still.matches ? 1 : 1 - Math.exp(-dt * 6);
    for (const a of list) {
      const k = this.kept.get(a.t.id) || { o: a.goal, a: a.show ? 1 : 0, spot: null };
      this.kept.set(a.t.id, k);
      const alpha = a.show ? 1 : 0;
      k.o += (a.goal - k.o) * ease;
      k.a += (alpha - k.a) * ease;
      if (Math.abs(a.goal - k.o) < 0.05) k.o = a.goal; else moving = true;
      if (Math.abs(alpha - k.a) < 0.02) k.a = alpha; else moving = true;
      a.kept = k;
      a.long = smooth(...ARROW_PX, a.px);
      const beside = a.p.map((_, i) => {
        let v = 0;
        for (const [b, hit] of a.near) if (b.show) v = Math.max(v, hit.w[i]);
        return v;
      });
      // Out once, not back in between two trains it has alongside.
      const before = [], after = [];
      for (let i = 0, m = 0; i < beside.length; i++) before[i] = m = Math.max(m, beside[i]);
      for (let i = beside.length - 1, m = 0; i >= 0; i--) after[i] = m = Math.max(m, beside[i]);
      a.q = a.p.map((p, i) => {
        const o = k.o * Math.min(before[i], after[i]) * a.long, n = this.normal(a.p, i);
        return [p[0] + n[0] * o, p[1] + n[1] * o];
      });
    }
    for (const a of [...list].sort((p, q) => p.look.selected - q.look.selected || p.look.rank - q.look.rank)) if (a.kept.a > 0) this.train(a);
    this.plates(list, W, H);
    g.globalAlpha = 1;
    if (moving) map.triggerRepaint();
    return { x: x0, y: y0, w, h, u: (w * ratio) / cw, v: (h * ratio) / ch, W, H };
  }

  train(a) {
    const { g, ratio, edge } = this, { q, look, long, cars } = a, n = cars.length;
    const alpha = a.kept.a * (look.faded ? 0.45 : 1), w = this.w * (look.selected ? 1.25 : 1);
    if (long > 0) {
      // Straight from car end to car end, as the cars are drawn, and stopping
      // short of the train's two ends by the line's round caps: the white is
      // then as thick there as along the sides.
      const ends = q.filter((_, i) => i % 2 === 0), inset = (p, to) => {
        const d = len(p, to), k = d ? Math.min(w / 2, d / 2) / d : 0;
        return [p[0] + (to[0] - p[0]) * k, p[1] + (to[1] - p[1]) * k];
      };
      [ends[0], ends[n]] = [inset(ends[0], ends[1]), inset(ends[n], ends[n - 1])];
      const line = () => {
        g.beginPath();
        ends.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      };
      g.lineCap = "round";
      g.globalAlpha = alpha * long;
      if (look.selected) { line(); g.lineWidth = w + 2 * edge + 4; g.strokeStyle = this.host.ink()[0]; g.stroke(); }
      g.save();
      g.shadowColor = "rgba(0,0,0,0.38)";
      g.shadowBlur = 3.5 * ratio;
      g.shadowOffsetY = 0.5 * ratio;
      line();
      g.lineWidth = w + 2 * edge;
      g.strokeStyle = "#fff";
      g.stroke();
      g.restore();
      const open = smooth(5.5, 8.5, a.carPx); // the gaps open as the cars get room
      if (open < 1) {
        line();
        g.lineWidth = w;
        g.strokeStyle = look.color;
        g.stroke();
        g.globalAlpha = alpha * long * open;
        g.lineCap = "butt";
        g.strokeStyle = "#fff";
        g.lineWidth = edge;
        for (let i = 1; i < n; i++) {
          const p = q[2 * i], m = this.normal(q, 2 * i), r = w / 2;
          g.beginPath();
          g.moveTo(p[0] - m[0] * r, p[1] - m[1] * r);
          g.lineTo(p[0] + m[0] * r, p[1] + m[1] * r);
          g.stroke();
        }
      } else {
        for (let i = 0; i < n; i++) {
          const p = q[2 * i], e = q[2 * i + 2], d = len(p, e);
          const l = -d / 2 + (i === n - 1 ? 0 : edge / 2), r = d / 2 - (i ? edge / 2 : 0);
          if (r <= l) continue;
          g.save();
          g.translate((p[0] + e[0]) / 2, (p[1] + e[1]) / 2);
          g.rotate(Math.atan2(p[1] - e[1], p[0] - e[0]));
          g.beginPath();
          // Square where cars meet, round at the train's two ends.
          const end = Math.min(w / 2, r - l), nose = i ? 0 : end, tail = i === n - 1 ? end : 0;
          g.roundRect(l, -w / 2, r - l, w, [tail, nose, nose, tail]);
          g.fillStyle = cars[i].power && n > 1 ? shade(look.color, 0.62) : look.color;
          g.fill();
          if (!i && r - l > 9) { // the front car points the way
            const s = w * 0.23, x = r - w * 0.42;
            g.beginPath();
            g.moveTo(x - s, -s);
            g.lineTo(x, 0);
            g.lineTo(x - s, s);
            g.lineWidth = Math.max(1.3, w * 0.17);
            g.lineCap = "round";
            g.strokeStyle = "#fff";
            g.stroke();
          }
          g.restore();
        }
      }
    }
    if (long < 1) { // the arrow it was (markerImage), giving way
      const m = this.normal(q, 0), k = look.selected ? 1.4 : 1;
      g.save();
      g.globalAlpha = alpha * (1 - long);
      g.translate(q[0][0], q[0][1]);
      g.rotate(Math.atan2(m[1], m[0]));
      g.scale(k, k);
      g.beginPath();
      g.moveTo(0, -10);
      g.lineTo(7.5, 8);
      g.lineTo(0, 4);
      g.lineTo(-7.5, 8);
      g.closePath();
      g.shadowColor = "rgba(0,0,0,0.42)";
      g.shadowBlur = 3.5 * ratio;
      g.lineWidth = 3;
      g.strokeStyle = "#fff";
      g.stroke();
      g.shadowColor = "transparent";
      g.fillStyle = look.color;
      g.fill();
      g.restore();
    }
  }

  // The counts of folded trains, then each train's plate (plateImage) where
  // one fits: beside its front, ahead of it, or at its tail.
  plates(list, W, H) {
    const { g, ratio } = this, taken = [], [ink, paper] = this.host.ink();
    g.textAlign = "center";
    g.textBaseline = "middle";
    const lifted = (blur, dy, shadow, draw) => {
      g.save();
      g.shadowColor = shadow;
      g.shadowBlur = blur * ratio;
      g.shadowOffsetY = dy * ratio;
      draw();
      g.restore();
    };
    g.globalAlpha = 1;
    for (const m of this.more) {
      lifted(4, 0, "rgba(0,0,0,0.3)", () => {
        g.beginPath();
        g.roundRect(m.x - 17, m.y - 12, 34, 24, 12);
        g.fillStyle = ink;
        g.fill();
      });
      g.fillStyle = paper;
      g.fillText(`+${m.n}`, m.x, m.y + 0.5);
      taken.push([m.x - 17, m.y - 12, m.x + 17, m.y + 12]);
    }
    const solid = list.filter((a) => a.kept.a > 0.4), r = this.w / 2 + 2.5;
    const free = (b) => b[0] > 4 && b[1] > 4 && b[2] < W - 4 && b[3] < H - 4 &&
      !taken.some((o) => b[0] < o[2] + 3 && b[2] > o[0] - 3 && b[1] < o[3] + 3 && b[3] > o[1] - 3) &&
      !solid.some((a) => a.box[2] + 60 > b[0] && a.box[0] - 60 < b[2] && a.q.some((p) => p[0] > b[0] - r && p[0] < b[2] + r && p[1] > b[1] - r && p[1] < b[3] + r));
    for (const a of [...solid].sort((p, q) => q.look.selected - p.look.selected || q.look.pinned - p.look.pinned || q.look.rank - p.look.rank)) {
      if (!a.look.plate) continue;
      const w = g.measureText(a.look.plate).width / 2 + 6, h = 12, gap = this.w / 2 + (a.long < 1 ? 11 : 7), last = a.q.length - 1;
      const out = a.kept.o < 0 ? -1 : 1; // the side its lane is on
      const put = (i, [x, y], k) => {
        const p = a.q[i], d = Math.abs(x) * w + Math.abs(y) * h + gap;
        return [p[0] + x * k * d, p[1] + y * k * d];
      };
      const ahead = ([x, y]) => [y, -x], front = Math.min(2, last), nf = this.normal(a.p, front), nb = this.normal(a.p, last);
      const spots = [put(front, nf, out), put(front, nf, -out), put(0, ahead(this.normal(a.p, 0)), 1), put(last, ahead(nb), -1), put(last, nb, out), put(last, nb, -out)];
      const fits = ([x, y]) => free([x - w, y - h, x + w, y + h]);
      const spot = a.kept.spot != null && fits(spots[a.kept.spot]) ? a.kept.spot : spots.findIndex(fits);
      a.kept.spot = spot < 0 ? null : spot;
      if (spot < 0) continue;
      const [x, y] = spots[spot];
      a.plate = [x - w, y - h, x + w, y + h];
      taken.push(a.plate);
      const card = () => { g.beginPath(); g.roundRect(x - w, y - h, 2 * w, 2 * h, 4); };
      g.globalAlpha = a.kept.a;
      lifted(3, 1, "rgba(0,0,0,0.25)", () => { card(); g.fillStyle = "#fff"; g.fill(); });
      g.save();
      card();
      g.clip();
      g.fillStyle = a.look.color;
      g.fillRect(x - w, y - h, 2 * w, 4.5);
      g.restore();
      g.beginPath();
      g.roundRect(x - w + 0.6, y - h + 0.6, 2 * w - 1.2, 2 * h - 1.2, 3.4);
      g.lineWidth = 1.2;
      g.strokeStyle = "#121417";
      g.stroke();
      g.fillStyle = "#121417";
      g.fillText(a.look.plate, x, y + 2.5);
    }
  }

  // What's at a point of the map, within `reach` px of a train's edge: { t,
  // x, y (its front) }, { more: a count of folded trains }, or null.
  hit({ x, y }, reach = 4) {
    const more = this.more.find((m) => Math.abs(m.x - x) < 17 + reach && Math.abs(m.y - y) < 12 + reach);
    if (more) return { more };
    let best = null, near = this.w / 2 + 1.5 + reach;
    for (const a of this.drawn) {
      if (!a.q || a.kept.a < 0.5) continue;
      const b = a.plate;
      if (b && x > b[0] && x < b[2] && y > b[1] && y < b[3]) return { t: a.t, x: a.q[0][0], y: a.q[0][1] };
      for (let i = 0; i < a.q.length - 1; i++) {
        const [px, py] = a.q[i], vx = a.q[i + 1][0] - px, vy = a.q[i + 1][1] - py;
        const u = clamp(((x - px) * vx + (y - py) * vy) / (vx * vx + vy * vy || 1), 0, 1), d = Math.hypot(px + vx * u - x, py + vy * u - y);
        if (d < near) { near = d; best = { t: a.t, x: a.q[0][0], y: a.q[0][1] }; }
      }
    }
    return best;
  }
}
