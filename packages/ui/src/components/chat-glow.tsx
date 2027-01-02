import { useEffect, useRef } from "react";

import { cn } from "@airwave/ui/lib/utils";

/** Screen pixels to one dot: the canvas is drawn this many times smaller and scaled up, crisp. */
const DOT = 3;
/** At most this many frames a second: the drift is slow, and a background shouldn't cost battery. */
const FRAME_MS = 1000 / 30;
/** Where the clock starts, so that the first frame (the only one without motion) is a good one. */
const HEAD_START = 40_000;
/** Brightest along the top and the sides, clear around the input. */
const MASK = "radial-gradient(150% 135% at 50% 110%, transparent 0%, transparent 42%, oklch(0 0 0 / 0.45) 66%, oklch(0 0 0) 92%)";

/** When the backgrounds' motion began (shared, so that a new one carries on where the last was). */
let born: number | null = null;

const VERTEX = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }`;

/*
 * Each dot is lit or not: a slow two-layer noise field (soft blobs drifting up and down past each other) against an
 * 8×8 ordered-dither threshold. 2D simplex noise after Ashima Arts / Stefan Gustavson, github.com/ashima/webgl-noise:
 *
 * Copyright (C) 2011 by Ashima Arts (Simplex noise). Copyright (C) 2011-2016 by Stefan Gustavson (Classic noise and others).
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
 * documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
 * persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and
 * this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED
 * "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 * MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
 * HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
 * ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 size;   // canvas size in dots
uniform float dotPx; // screen pixels per dot
uniform float time;  // seconds
uniform vec3 ink;
out vec4 color;

vec3 wrap(vec3 x) { return x - floor(x / 289.0) * 289.0; }
vec3 shuffle(vec3 x) { return wrap((x * 34.0 + 1.0) * x); }

float simplex(vec2 p) {
  const vec4 K = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 cell = floor(p + dot(p, K.yy));
  vec2 a = p - cell + dot(cell, K.xx);
  vec2 step1 = a.x > a.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec2 b = a - step1 + K.xx;
  vec2 c = a + K.zz;
  cell = cell - floor(cell / 289.0) * 289.0;
  vec3 h = shuffle(shuffle(cell.y + vec3(0.0, step1.y, 1.0)) + cell.x + vec3(0.0, step1.x, 1.0));
  vec3 falloff = max(0.5 - vec3(dot(a, a), dot(b, b), dot(c, c)), 0.0);
  falloff *= falloff;
  falloff *= falloff;
  vec3 gx = 2.0 * fract(h * K.www) - 1.0;
  vec3 gy = abs(gx) - 0.5;
  gx -= floor(gx + 0.5);
  falloff *= 1.79284291400159 - 0.85373472095314 * (gx * gx + gy * gy);
  vec3 g = vec3(gx.x * a.x + gy.x * a.y, gx.y * b.x + gy.y * b.y, gx.z * c.x + gy.z * c.y);
  return 130.0 * dot(falloff, g);
}

// The 8×8 Bayer threshold of a dot, from 0 to 1, built bit by bit: each level splits a cell into four in the order 0 2 3 1,
// the finest level weighing most.
float bayer8(vec2 at) {
  ivec2 p = ivec2(mod(at, 8.0));
  int v = 0;
  for (int bit = 0; bit < 3; bit++) {
    int x = (p.x >> bit) & 1;
    int y = (p.y >> bit) & 1;
    v = v * 4 + ((x ^ y) * 2 + y);
  }
  return float(v) / 64.0;
}

void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  // Where the dot is, in screen pixels from the middle, halved: the blobs are about a screen wide.
  vec2 at = ((cell + 0.5) - 0.5 * size) * dotPx / 2.0 + 0.5;
  vec2 uv = at * 0.001;
  float t = 0.5 * time;
  float field = 0.5 + 0.25 * simplex(uv - vec2(0.0, 0.3 * t)) + 0.25 * simplex(2.0 * uv + vec2(0.0, 0.32 * t));
  field = smoothstep(0.3, 0.9, field);
  float lit = step(0.5, field + bayer8(cell) - 0.5);
  color = vec4(ink * lit, lit);
}`;

function program(gl: WebGL2RenderingContext): WebGLProgram | null {
  const shader = (type: number, source: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = shader(gl.VERTEX_SHADER, VERTEX);
  const fs = shader(gl.FRAGMENT_SHADER, FRAGMENT);
  if (!vs || !fs) return null;
  const p = gl.createProgram()!;
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
}

/** The element's computed text color as the shader takes it (0 to 1, sRGB); the theme's are oklch. */
function inkOf(element: Element): [number, number, number] {
  const pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!pixel) return [0, 0, 0];
  pixel.fillStyle = getComputedStyle(element).color;
  pixel.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = pixel.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255];
}

/**
 * An empty chat's background: dots lit by a slow drifting noise through an 8×8 ordered dither, drawn a third
 * of the size and scaled up so each dot is a crisp 3px square. Color and strength are `--chat-glow-ink` and
 * `--chat-glow-opacity` (styles/chat.css). It draws at most 30 frames a second and none while `paused`, off screen or in
 * a hidden tab; with reduced motion it is one still frame.
 */
export function ChatGlow({ className, paused = false }: { className?: string; paused?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const pausedNow = useRef(paused);
  const restart = useRef<(() => void) | null>(null);

  useEffect(() => {
    pausedNow.current = paused;
    restart.current?.();
  }, [paused]);

  useEffect(() => {
    const frameElement = ref.current;
    if (!frameElement) return;
    // A canvas of its own for each run: the cleanup gives its context up for good (browsers keep about 16).
    const canvas = document.createElement("canvas");
    canvas.className = "size-full text-(--chat-glow-ink) [image-rendering:pixelated]";
    frameElement.append(canvas);
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: "low-power" });
    const p = gl && program(gl);
    if (!gl || !p) return () => canvas.remove();
    gl.useProgram(p);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(p, "corner");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    const u = { size: gl.getUniformLocation(p, "size"), dotPx: gl.getUniformLocation(p, "dotPx"), time: gl.getUniformLocation(p, "time"), ink: gl.getUniformLocation(p, "ink") };
    gl.uniform1f(u.dotPx, DOT);

    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    born ??= performance.now() - HEAD_START;
    const origin = born;
    let frame = 0;
    let drawn = 0;
    let visible = false;

    const draw = (now: number) => {
      const w = Math.max(1, Math.ceil(canvas.clientWidth / DOT));
      const h = Math.max(1, Math.ceil(canvas.clientHeight / DOT));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
      gl.uniform2f(u.size, w, h);
      gl.uniform1f(u.time, (now - origin) / 1000);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      drawn = now;
    };
    const loop = (now: number) => {
      // A few ms of slack, or a 60 Hz screen's every second frame would come just too early.
      if (now - drawn >= FRAME_MS - 4) draw(now);
      frame = requestAnimationFrame(loop);
    };
    const start = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!visible || pausedNow.current || document.hidden) return;
      if (still.matches) draw(origin + HEAD_START);
      else frame = requestAnimationFrame(loop);
    };
    const recolor = () => {
      gl.uniform3fv(u.ink, inkOf(canvas));
      start();
    };

    const seen = new IntersectionObserver((entries) => {
      visible = entries.at(-1)?.isIntersecting ?? false;
      start();
    });
    seen.observe(canvas);
    const resized = new ResizeObserver(() => still.matches && start());
    resized.observe(canvas);
    const themed = new MutationObserver(recolor);
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    document.addEventListener("visibilitychange", start);
    still.addEventListener("change", start);
    restart.current = start;
    recolor();
    return () => {
      restart.current = null;
      cancelAnimationFrame(frame);
      seen.disconnect();
      resized.disconnect();
      themed.disconnect();
      document.removeEventListener("visibilitychange", start);
      still.removeEventListener("change", start);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(p);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
    };
  }, []);

  return (
    <div ref={ref} data-slot="chat-glow" aria-hidden className={cn("pointer-events-none opacity-(--chat-glow-opacity)", className)} style={{ maskImage: MASK, WebkitMaskImage: MASK }} />
  );
}
