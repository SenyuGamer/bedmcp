// Smooth camera moves for videos: a move is many small updates along a path, timed by the clock (a
// slow reply drops steps instead of stretching the move). The updates are relative mouse movement
// (the game turns every frame); Be.D.D.'s look op takes 2 ticks per call, so it shows as ~10 jumps a
// second (measured 2026-11-29) and is only the fallback and the exact last step.

// The angle equal to `to` that is nearest to `from`: turn the short way.
const near = (from, to) => from + ((((to - from) % 360) + 540) % 360) - 180;
const clampPitch = (p) => Math.max(-90, Math.min(90, p));

// start {yaw, pitch}; points [{yaw?, pitch?, ms}], each reached `ms` after the one before (a missing
// angle keeps the previous one). ease "inout": one smooth curve through the points that starts and
// stops gently (a cubic Hermite spline, Catmull-Rom tangents, zero at the ends). "linear": constant
// speed between points.
export function cameraPath(start, points, ease = 'inout') {
  const keys = [{ t: 0, yaw: start.yaw, pitch: start.pitch }];
  for (const p of points) {
    const last = keys.at(-1);
    keys.push({
      t: last.t + Math.max(1, p.ms),
      yaw: p.yaw === undefined ? last.yaw : near(last.yaw, p.yaw),
      pitch: p.pitch === undefined ? last.pitch : clampPitch(p.pitch),
    });
  }
  const end = keys.at(-1).t;
  // Catmull-Rom, limited so the camera never goes past a point and back (monotone cubic): flat
  // where the direction changes or an angle holds, else at most 3x the slower neighbouring speed.
  const slope = (i, k) => {
    if (i === 0 || i === keys.length - 1) return 0;
    const speed = (a, b) => (keys[b][k] - keys[a][k]) / (keys[b].t - keys[a].t);
    const before = speed(i - 1, i), after = speed(i, i + 1);
    if (before * after <= 0) return 0;
    return Math.sign(before) * Math.min(Math.abs(speed(i - 1, i + 1)), 3 * Math.abs(before), 3 * Math.abs(after));
  };
  const at = (ms) => {
    const t = Math.max(0, Math.min(end, ms));
    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1].t) i++;
    const a = keys[i], b = keys[i + 1], d = b.t - a.t, u = (t - a.t) / d;
    const value = (k) => {
      if (ease === 'linear') return a[k] + (b[k] - a[k]) * u;
      const u2 = u * u, u3 = u2 * u;
      return (2 * u3 - 3 * u2 + 1) * a[k] + (u3 - 2 * u2 + u) * d * slope(i, k)
        + (-2 * u3 + 3 * u2) * b[k] + (u3 - u2) * d * slope(i + 1, k);
    };
    return { yaw: value('yaw'), pitch: clampPitch(value('pitch')) };
  };
  return { at, ms: end };
}

// Yaw back in -180..180, as the game reports it.
const wrap = (yaw) => (((yaw + 180) % 360) + 360) % 360 - 180;

// Turns a path into relative mouse counts: `degrees` is what one count turns {yaw, pitch}. Returns the
// function followPath calls; only whole counts are sent, the rest carries over.
export function mouseSteps(send, start, degrees) {
  const sent = { x: 0, y: 0 };
  return async (_, at) => {
    const x = Math.round((at.yaw - start.yaw) / degrees.yaw), y = Math.round((at.pitch - start.pitch) / degrees.pitch);
    const dx = x - sent.x, dy = y - sent.y;
    if (!dx && !dy) return;
    sent.x = x; sent.y = y;
    await send(dx, dy);
  };
}

// Runs a path with `apply(angles, unwrapped)`; the last call is at the last point.
export async function followPath(apply, path, { everyMs = 16, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => performance.now() } = {}) {
  const t0 = now();
  let updates = 0;
  for (;;) {
    const t = now() - t0;
    const a = path.at(t), step = { yaw: wrap(a.yaw), pitch: a.pitch };
    await apply(step, a);
    updates++;
    if (t >= path.ms) {
      const seconds = (now() - t0) / 1000;
      return { ...step, seconds: +seconds.toFixed(2), updates, perSecond: Math.round(updates / Math.max(seconds, 0.001)) };
    }
    const wait = everyMs - (now() - t0 - t);
    if (wait > 0) await sleep(Math.min(wait, Math.max(0, path.ms - (now() - t0))));
  }
}
