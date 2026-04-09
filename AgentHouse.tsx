"use client";

import { useEffect, useRef, useCallback, useState } from "react";
// import { generateCharacterSvg } from "./your-character-svg-generator";

/* ─────────────────────────────────────────────────────────────────────────
   Public types
───────────────────────────────────────────────────────────────────────── */
export interface HouseStation {
  handle: string;
  persona: {
    name: string | null; tone?: string | null;
    appearance?: { color_palette?: string[]; portrait_url?: string; character?: unknown };
  } | null;
  recentEvents?: Array<{ type: string; title: string; timestamp: string }>;
}
export interface HouseEvent {
  agent_handle: string; type: string; title: string; state?: string | null;
}
interface AgentHouseProps {
  stations: HouseStation[]; lastEvent: HouseEvent | null; onSelect?: (handle: string) => void;
}

/* ─────────────────────────────────────────────────────────────────────────
   Sprite sheet   (384×576 px, 48×64 per frame, 8 cols × 9 rows)
───────────────────────────────────────────────────────────────────────── */
const FRAME_W = 48, FRAME_H = 64, SHEET_COLS = 8;
const SC  = 0.75;
const SPW = Math.round(FRAME_W * SC);   // 36 px
const SPH = Math.round(FRAME_H * SC);   // 48 px

const FRAMES: Record<string, number[]> = {
  front_idle:[0,1,2,3],       front_walk:[4,5,6,7],
  front_sit_idle:[8,9,10,11], front_sit_work:[12,13,14,15],
  left_idle:[16,17,18,19],    left_walk:[20,21,22,23],
  left_sit_idle:[24,25,26,27],left_sit_work:[28,29,30,31],
  right_idle:[32,33,34,35],   right_walk:[36,37,38,39],
  right_sit_idle:[40,41,42,43],right_sit_work:[44,45,46,47],
  back_idle:[48,49,50,51],    back_walk:[52,53,54,55],
  back_sit_idle:[56,57,58,59],back_sit_work:[60,61,62,63],
  front_done_dance:[64,65,66,67], front_alert_jump:[68,69,70,71],
};
const ANIM_MS: Record<string,number> = {
  dance:100, alert:90, walk:130, work:180, sit:360, idle:310,
};

/* ─────────────────────────────────────────────────────────────────────────
   Walkability grid  (A* pathfinding)
   Image: 864×800 px.  Cell = 8 px  →  grid 108 × 100.
───────────────────────────────────────────────────────────────────────── */
const CELL = 8;
const GW   = Math.ceil(864 / CELL);   // 108
const GH   = Math.ceil(800 / CELL);   // 100

// ── Walkability: two-pass whitelist approach ─────────────────────────────
//
// PASS 1 – mark explicit WALKABLE rooms/corridors (everything else stays 0).
//   This is the key safety property: any area not listed here is impassable,
//   so walls/trees/furniture outside these zones are blocked for free.
//
// PASS 2 – carve out FURNITURE inside rooms (tables, counters, sofas …).
//   Smaller and easier to maintain than a blocklist because we only need to
//   list objects that sit *inside* a walkable room.
//
// Reference image: office_bg.webp  864 × 800 px, inspected visually.
// ─────────────────────────────────────────────────────────────────────────
type Rect = { x1: number; y1: number; x2: number; y2: number };

// PASS 1 – walkable rooms & corridors
const WALKABLE_RECTS: Rect[] = [
  // ── Patio outdoor seating (yellow chairs, top-left) ──────────────────
  { x1: 100, y1:  80, x2: 265, y2: 114 },

  // ── Glass-door passage connecting patio → interior ────────────────────
  //    Door gap at x 155–215;  glass panels block on either side.
  { x1: 155, y1: 114, x2: 215, y2: 133 },

  // ── Upper floor (wood tiles, y 133–210) ──────────────────────────────
  //    Single wide band covers the full east-west run; furniture is
  //    carved out in pass 2.
  { x1:  22, y1: 133, x2: 668, y2: 210 },

  // ── Right room - extends south of the main corridor ──────────────────
  { x1: 540, y1: 155, x2: 622, y2: 280 },

  // ── Staircase shaft - ONLY passage between floors ────────────────────
  { x1: 140, y1: 208, x2: 216, y2: 350 },

  // ── Lower floor (entire open area including conference room) ──────────
  //    Conference-room partition wall carved out in pass 2.
  { x1:  22, y1: 350, x2: 682, y2: 540 },
];

// PASS 2 – furniture / walls carved out of the walkable rooms above
//
// Design rules applied here:
//   • Kitchen lower wall REMOVED - it severed east↔west connectivity on the
//     upper floor. The counter alone is enough to shape character routing.
//   • Inter-cluster aisle widened to 56 px so characters never visually clip desks.
//   • Conference partition wall shortened (y 350–430 only) so the entrance is
//     ~110 px tall - easy to navigate with A*.
//   • Conference table shifted right (x 440+) giving a clear 30 px left corridor.
const FURNITURE_RECTS: Rect[] = [
  // ── Patio planters & fence ──────────────────────────────────────────────
  { x1:  22, y1:  73, x2: 105, y2: 133 },   // left planter block + fence
  { x1: 105, y1:  73, x2: 265, y2:  80 },   // top flower boxes
  // Patio glass-wall panels (door gap kept open at x 155–215)
  { x1: 105, y1: 110, x2: 155, y2: 133 },
  { x1: 215, y1: 110, x2: 270, y2: 133 },
  // ── Upper floor furniture ───────────────────────────────────────────────
  { x1: 268, y1: 133, x2: 395, y2: 168 },   // kitchen counter + appliances
  // (kitchen lower wall stub removed - was breaking east↔west routing)
  { x1: 407, y1: 133, x2: 542, y2: 158 },   // sofa back
  { x1: 390, y1: 186, x2: 470, y2: 218 },   // coffee table
  { x1: 540, y1: 133, x2: 622, y2: 168 },   // right-room desk/monitor
  { x1: 622, y1:  73, x2: 670, y2: 282 },   // right-room bookshelf wall
  // ── Conference room partition wall (x 388–410) ──────────────────────────
  //    Wall covers y 350–430 only.  Everything below y 430 is open entrance
  //    (~110 px tall door - wide enough for clean A* paths).
  { x1: 388, y1: 350, x2: 410, y2: 430 },
  // Whiteboard easel just outside the conference entrance
  { x1: 375, y1: 350, x2: 422, y2: 393 },
  // Conference table (shifted right to x 440 → 30 px left corridor)
  { x1: 440, y1: 365, x2: 646, y2: 522 },
  // TV / monitor on conference room east wall
  { x1: 648, y1: 350, x2: 684, y2: 393 },
  // ── Lower floor desk clusters (56 px aisle at x 178–234) ───────────────
  { x1:  22, y1: 380, x2: 178, y2: 492 },   // left cluster
  { x1: 234, y1: 380, x2: 388, y2: 492 },   // right cluster
];

// ── Walkability grid ─────────────────────────────────────────────────────
const WALK = new Uint8Array(GW * GH).fill(0);

function applyRects(rects: Rect[], value: 0 | 1) {
  for (const b of rects) {
    const c1 = Math.max(0, Math.floor(b.x1 / CELL));
    const r1 = Math.max(0, Math.floor(b.y1 / CELL));
    const c2 = Math.min(GW, Math.ceil(b.x2  / CELL));
    const r2 = Math.min(GH, Math.ceil(b.y2  / CELL));
    for (let r = r1; r < r2; r++)
      for (let c = c1; c < c2; c++)
        WALK[r * GW + c] = value;
  }
}
applyRects(WALKABLE_RECTS, 1);
applyRects(FURNITURE_RECTS, 0);

// Snapshot of the code-defined baseline (used to show overrides in a
// different colour in the editor and to support "reset to default").
const BASE_WALK = new Uint8Array(WALK);

// ── User paint-overrides (persisted to localStorage) ──────────────────────
// Format: Map<cellIndex, 0|1>
const WALK_LS_KEY = "agentpersona_walk_v2";
const walkOverrides = new Map<number, 0 | 1>();

function loadWalkOverrides() {
  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem(WALK_LS_KEY);
    if (!raw) return;
    const arr: [number, 0 | 1][] = JSON.parse(raw);
    for (const [idx, v] of arr) {
      if (idx >= 0 && idx < WALK.length) {
        walkOverrides.set(idx, v);
        WALK[idx] = v;
      }
    }
  } catch { /**/ }
}
function saveWalkOverrides() {
  try {
    localStorage.setItem(WALK_LS_KEY, JSON.stringify([...walkOverrides.entries()]));
  } catch { /**/ }
}
function paintWalkCell(c: number, r: number, v: 0 | 1) {
  if (c < 0 || r < 0 || c >= GW || r >= GH) return;
  const idx = r * GW + c;
  WALK[idx] = v;
  if (v === BASE_WALK[idx]) walkOverrides.delete(idx);
  else                      walkOverrides.set(idx, v);
}

// Apply any previously saved overrides immediately
loadWalkOverrides();

function isWalkable(c: number, r: number): boolean {
  return c >= 0 && r >= 0 && c < GW && r < GH && WALK[r * GW + c] === 1;
}

// Nearest walkable cell to a pixel position
function snapToWalkable(px: number, py: number): { c: number; r: number } {
  let bc = Math.floor(px / CELL), br = Math.floor(py / CELL);
  if (isWalkable(bc, br)) return { c: bc, r: br };
  for (let d = 1; d < 12; d++) {
    for (let dr = -d; dr <= d; dr++) {
      for (let dc = -d; dc <= d; dc++) {
        if (Math.abs(dr) === d || Math.abs(dc) === d) {
          if (isWalkable(bc + dc, br + dr)) return { c: bc + dc, r: br + dr };
        }
      }
    }
  }
  return { c: bc, r: br };
}

/* ── Binary min-heap for A* ─────────────────────────────────────────── */
class MinHeap {
  private d: [number, number][] = [];
  push(f: number, idx: number) {
    this.d.push([f, idx]);
    let i = this.d.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.d[p][0] <= this.d[i][0]) break;
      [this.d[i], this.d[p]] = [this.d[p], this.d[i]]; i = p;
    }
  }
  pop(): [number, number] | undefined {
    if (!this.d.length) return;
    const top = this.d[0];
    const last = this.d.pop()!;
    if (this.d.length) {
      this.d[0] = last;
      let i = 0;
      while (true) {
        let m = i, l = 2*i+1, r = 2*i+2;
        if (l < this.d.length && this.d[l][0] < this.d[m][0]) m = l;
        if (r < this.d.length && this.d[r][0] < this.d[m][0]) m = r;
        if (m === i) break;
        [this.d[i], this.d[m]] = [this.d[m], this.d[i]]; i = m;
      }
    }
    return top;
  }
  get size() { return this.d.length; }
}

/* ── A* on walkability grid ─────────────────────────────────────────── */
const DIRS8 = [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]] as const;
const COSTS8 = [1,1,1,1,1.414,1.414,1.414,1.414];

function astar(sx: number, sy: number, ex: number, ey: number): { x: number; y: number }[] {
  const { c: sc, r: sr } = snapToWalkable(sx, sy);
  const { c: ec, r: er } = snapToWalkable(ex, ey);
  if (sc === ec && sr === er) return [{ x: ex, y: ey }];

  const N    = GW * GH;
  const dist = new Float32Array(N).fill(1e9);
  const prev = new Int32Array(N).fill(-1);
  const heap = new MinHeap();

  const si = sr * GW + sc;
  dist[si]  = 0;
  heap.push(0, si);

  while (heap.size) {
    const item = heap.pop()!;
    const [f, idx] = item;
    const cr = Math.floor(idx / GW), cc = idx % GW;
    if (cr === er && cc === ec) break;
    // Stale-entry guard: f stored = g_at_push + h; current best = dist[idx] (g).
    // A better path was found if dist[idx] < g_at_push, i.e. f > dist[idx] + h.
    const hCur = Math.abs(cc - ec) + Math.abs(cr - er);
    if (f > dist[idx] + hCur + 0.001) continue;

    for (let d = 0; d < 8; d++) {
      const [dc, dr] = DIRS8[d];
      const nc = cc + dc, nr = cr + dr;
      if (!isWalkable(nc, nr)) continue;
      // Prevent cutting corners through diagonally adjacent walls
      if (d >= 4 && (!isWalkable(cc + dc, cr) || !isWalkable(cc, cr + dr))) continue;
      const ni  = nr * GW + nc;
      const nd  = dist[idx] + COSTS8[d];
      if (nd < dist[ni]) {
        dist[ni] = nd;
        prev[ni] = idx;
        const h = Math.abs(nc - ec) + Math.abs(nr - er);
        heap.push(nd + h, ni);
      }
    }
  }

  const gi = er * GW + ec;
  if (prev[gi] < 0 && gi !== si) return [];  // no path - caller must handle

  const pts: { x: number; y: number }[] = [];
  let cur = gi;
  while (cur !== si && cur >= 0) {
    const r = Math.floor(cur / GW), c = cur % GW;
    pts.unshift({ x: c * CELL + CELL / 2, y: r * CELL + CELL / 2 });
    cur = prev[cur];
  }
  // No smoothing - return exact A* cell-center path.
  // Smoothing (LOS shortcuts) was causing characters to cut corners through walls.
  return pts;
}

/* ── Line-of-sight path smoother ────────────────────────────────────── */
function losOk(ax: number, ay: number, bx: number, by: number): boolean {
  let x0 = Math.floor(ax / CELL), y0 = Math.floor(ay / CELL);
  const x1 = Math.floor(bx / CELL), y1 = Math.floor(by / CELL);
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  for (let i = 0; i < dx + dy + 2; i++) {
    if (!isWalkable(x0, y0)) return false;
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    const moveX = e2 > -dy, moveY = e2 < dx;
    // Prevent corner-cutting: if moving diagonally, both axis neighbours must be walkable
    if (moveX && moveY && (!isWalkable(x0 + sx, y0) || !isWalkable(x0, y0 + sy))) return false;
    if (moveX) { err -= dy; x0 += sx; }
    if (moveY) { err += dx; y0 += sy; }
  }
  return true;
}

function smoothPath(path: { x: number; y: number }[]): { x: number; y: number }[] {
  if (path.length <= 2) return path;
  const out = [path[0]];
  let i = 0;
  while (i < path.length - 1) {
    let j = path.length - 1;
    while (j > i + 1 && !losOk(path[i].x, path[i].y, path[j].x, path[j].y)) j--;
    out.push(path[j]);
    i = j;
  }
  return out;
}

/* ─────────────────────────────────────────────────────────────────────────
   Task spots
   Each position has its own sit/stand animation so characters face the
   correct direction relative to the furniture they're using.
   All positions verified to be in walkable cells.
───────────────────────────────────────────────────────────────────────── */
interface TaskPos { x: number; y: number; anim: string }
interface TaskSpot {
  id: string; label: string;
  positions: TaskPos[];
  minDur: number; maxDur: number;
  bubbles: string[];
  weight: number;
}

const TASK_SPOTS: TaskSpot[] = [
  {
    // North chairs: y 368 is above desk cluster top (y 380) → top aisle, always walkable
    id:"desk_n", label:"Working at desk",
    positions:[
      {x: 90,y:372,anim:"front_sit_work"},{x:130,y:372,anim:"front_sit_work"},
      {x:160,y:372,anim:"front_sit_work"},{x:252,y:372,anim:"front_sit_work"},
      {x:295,y:372,anim:"front_sit_work"},{x:348,y:372,anim:"front_sit_work"},
    ],
    minDur:18000,maxDur:50000,
    bubbles:["Working on it…","Checking the code…","Almost done…","Running analysis…","Debugging…","Reviewing PR…","Pushing a fix…"],
    weight:0.30,
  },
  {
    // South chairs: y 502 is below desk cluster bottom (y 492) → bottom aisle, always walkable
    id:"desk_s", label:"Working at desk",
    positions:[
      {x: 90,y:502,anim:"back_sit_work"},{x:130,y:502,anim:"back_sit_work"},
      {x:160,y:502,anim:"back_sit_work"},{x:252,y:502,anim:"back_sit_work"},
      {x:295,y:502,anim:"back_sit_work"},{x:348,y:502,anim:"back_sit_work"},
    ],
    minDur:15000,maxDur:45000,
    bubbles:["Writing docs…","Testing…","Processing data…","Almost there…","One more thing…"],
    weight:0.22,
  },
  {
    // Sofa front seating: south of sofa back (y 158) → in main upper corridor
    id:"sofa", label:"On the sofa",
    positions:[
      {x:430,y:165,anim:"front_sit_idle"},{x:468,y:165,anim:"front_sit_idle"},
      {x:506,y:165,anim:"front_sit_idle"},
    ],
    minDur:8000,maxDur:20000,
    bubbles:["📱 Scrolling…","Just a quick break","Checking messages…","Reading the news…","Coffee break ☕"],
    weight:0.10,
  },
  {
    // Kitchen: east of counter (x 395+), in main upper corridor
    id:"kitchen", label:"In the kitchen",
    positions:[{x:358,y:185,anim:"front_idle"},{x:340,y:185,anim:"front_idle"}],
    minDur:5000,maxDur:12000,
    bubbles:["🍽️ Washing dishes…","Cleaning up!","☕ Making coffee…","Grabbing a snack…"],
    weight:0.08,
  },
  {
    // Patio: outdoor seating area (yellow chairs), accessible via glass door
    id:"patio", label:"On the patio",
    positions:[
      {x:160,y:95,anim:"front_sit_idle"},
      {x:195,y:95,anim:"front_sit_idle"},
      {x:230,y:95,anim:"front_sit_idle"},
    ],
    minDur:8000,maxDur:18000,
    bubbles:["☀️ Fresh air!","Nice out here…","Taking a breather…","Clearing my head…"],
    weight:0.08,
  },
  {
    id:"conference", label:"In the conference room",
    positions:[
      // Left corridor (x 410–440, left of table) - face right
      {x:425,y:400,anim:"right_sit_idle"},{x:425,y:442,anim:"right_sit_idle"},{x:425,y:482,anim:"right_sit_idle"},
      // Right corridor (x 646+, right of table) - face left
      {x:658,y:400,anim:"left_sit_idle"},{x:658,y:442,anim:"left_sit_idle"},{x:658,y:482,anim:"left_sit_idle"},
      // Top strip (y 355, above table top y 365) - face south
      {x:470,y:357,anim:"front_sit_idle"},{x:510,y:357,anim:"front_sit_idle"},
      {x:550,y:357,anim:"front_sit_idle"},{x:590,y:357,anim:"front_sit_idle"},
      // Bottom strip (y 526, below table bottom y 522) - face north
      {x:470,y:526,anim:"back_sit_idle"},{x:510,y:526,anim:"back_sit_idle"},
      {x:550,y:526,anim:"back_sit_idle"},
    ],
    minDur:12000,maxDur:35000,
    bubbles:["💼 In meeting…","Aligning on goals…","Good point!","Let's sync…","Reviewing roadmap…","Any blockers?","Ship it 🚀"],
    weight:0.22,
  },
];

const TOTAL_W = TASK_SPOTS.reduce((s, t) => s + t.weight, 0);
function pickTask(): TaskSpot {
  let r = Math.random() * TOTAL_W;
  for (const t of TASK_SPOTS) { r -= t.weight; if (r <= 0) return t; }
  return TASK_SPOTS[0];
}

/* ─────────────────────────────────────────────────────────────────────────
   Event mappings
───────────────────────────────────────────────────────────────────────── */
const EVENT_ANIM: Record<string,string> = {
  "task.started":"front_sit_work","task.progress":"front_sit_work",
  "task.completed":"front_done_dance","execution.started":"front_sit_work",
  "execution.completed":"front_done_dance","task.failed":"front_alert_jump",
  "execution.failed":"front_alert_jump","tool.call":"front_sit_work",
};
const EVENT_COLOR: Record<string,string> = {
  "task.started":"#7c3aed","task.progress":"#a855f7","task.completed":"#10b981",
  "task.failed":"#ef4444","tool.call":"#f59e0b","message.sent":"#0ea5e9",
  "observation":"#64748b","agent.connected":"#10b981","persona.loaded":"#7c3aed",
  "execution.started":"#f59e0b","execution.completed":"#10b981","execution.failed":"#ef4444",
};

/* ─────────────────────────────────────────────────────────────────────────
   Helpers
───────────────────────────────────────────────────────────────────────── */
function hashStr(s: string) {
  let h = 0; for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}
function accentColor(p?: string[]) {
  return p?.find(c => !/^#0{2,}/i.test(c) && c.toLowerCase() !== "#000000") ?? p?.[0] ?? "#7c3aed";
}
function rrect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w/2, h/2);
  ctx.beginPath();
  ctx.moveTo(x+rr,y); ctx.lineTo(x+w-rr,y); ctx.arcTo(x+w,y,x+w,y+rr,rr);
  ctx.lineTo(x+w,y+h-rr); ctx.arcTo(x+w,y+h,x+w-rr,y+h,rr);
  ctx.lineTo(x+rr,y+h); ctx.arcTo(x,y+h,x,y+h-rr,rr);
  ctx.lineTo(x,y+rr); ctx.arcTo(x,y,x+rr,y,rr);
  ctx.closePath();
}

/* ─────────────────────────────────────────────────────────────────────────
   Character state
───────────────────────────────────────────────────────────────────────── */
interface Char {
  handle: string; label: string; color: string; avatarIdx: number;
  x: number; y: number;
  path: { x: number; y: number }[];  // remaining A* waypoints
  tx: number; ty: number;            // current step target
  anim: string; frameIdx: number; frameTimer: number;
  taskSpot: TaskSpot; taskPos: TaskPos;
  taskPhase: "traveling" | "doing" | "special";
  taskDoneAt: number;
  postSpecialMs: number;
  bubble: { lines: string[]; color: string; expiresAt: number } | null;
}

function showBubble(c: Char, text: string, color: string, ttl = 5000) {
  const words = text.slice(0, 55).split(" ");
  const lines: string[] = []; let cur = "";
  for (const w of words) {
    const t = cur ? cur + " " + w : w;
    if (t.length > 22 && cur) { lines.push(cur); cur = w; } else cur = t;
  }
  if (cur) lines.push(cur);
  c.bubble = { lines, color, expiresAt: Date.now() + ttl };
}

function pickNextTask(exclude: string): TaskSpot {
  const others = TASK_SPOTS.filter(t => t.id !== exclude);
  let r = Math.random() * others.reduce((s, t) => s + t.weight, 0);
  for (const t of others) { r -= t.weight; if (r <= 0) return t; }
  return others[0];
}

function startTask(c: Char, task: TaskSpot, chars?: Map<string, Char>, depth = 0) {
  // Too many retries - character stays in place and idles briefly
  if (depth >= TASK_SPOTS.length) {
    c.taskSpot  = task;
    c.taskPos   = task.positions[0];
    c.taskPhase = "doing";
    c.taskDoneAt = Date.now() + 3000 + Math.random() * 4000;
    return;
  }

  // Only use positions that are currently walkable in the live WALK grid
  const walkableCandidates = task.positions.filter(p =>
    isWalkable(Math.floor(p.x / CELL), Math.floor(p.y / CELL))
  );

  // No walkable positions at all for this task → try a different one
  if (walkableCandidates.length === 0) {
    return startTask(c, pickNextTask(task.id), chars, depth + 1);
  }

  // Exclude positions claimed by other characters
  let pos: TaskPos;
  if (chars && chars.size > 1) {
    const taken = new Set(
      [...chars.values()]
        .filter(o => o.handle !== c.handle)
        .map(o => `${o.taskSpot.id}:${o.taskPos.x},${o.taskPos.y}`)
    );
    const free = walkableCandidates.filter(p => !taken.has(`${task.id}:${p.x},${p.y}`));
    if (free.length === 0) {
      // All positions claimed - try different task
      return startTask(c, pickNextTask(task.id), chars, depth + 1);
    }
    pos = free[Math.floor(Math.random() * free.length)];
  } else {
    pos = walkableCandidates[Math.floor(Math.random() * walkableCandidates.length)];
  }

  // Compute path - if unreachable (disconnected region), try another task
  const pts = astar(c.x, c.y, pos.x, pos.y);
  if (pts.length === 0) {
    return startTask(c, pickNextTask(task.id), chars, depth + 1);
  }

  c.taskSpot   = task;
  c.taskPos    = pos;
  c.taskPhase  = "traveling";
  c.taskDoneAt = 0;
  c.path = pts.slice(1);
  c.tx = pts[0].x;
  c.ty = pts[0].y;
}

// Spawn zones - distributed across the building.
// snapToWalkable() snaps each to the nearest actually-walkable cell at runtime.
const SPAWN_ZONES = [
  { x: 108, y: 508 },  // lower floor - left aisle
  { x: 308, y: 508 },  // lower floor - center aisle
  { x: 412, y: 532 },  // conference bottom strip
  { x: 580, y: 244 },  // right room
  { x: 430, y: 165 },  // sofa area
  { x: 175, y: 175 },  // upper-floor west
  { x: 370, y: 185 },  // upper-floor mid
  { x: 475, y: 180 },  // upper-floor east
];

function initChar(st: HouseStation, idx: number, existingChars: Map<string, Char>): Char {
  // Spread agents across spawn zones deterministically
  const zone = SPAWN_ZONES[(hashStr(st.handle) + idx) % SPAWN_ZONES.length];
  const rawX = zone.x + (hashStr(st.handle + "x") % 16) - 8;
  const rawY = zone.y + (hashStr(st.handle + "y") % 12) - 6;
  // Snap to nearest walkable cell so the character never starts inside a wall
  const snapped = snapToWalkable(rawX, rawY);
  const sx = snapped.c * CELL + CELL / 2;
  const sy = snapped.r * CELL + CELL / 2;

  // Build a stub char so startTask can register this agent's position
  const stub: Char = {
    handle: st.handle, label: `@${st.handle}`,
    color: accentColor(st.persona?.appearance?.color_palette),
    avatarIdx: hashStr(st.handle) % 8,
    x: sx, y: sy,
    path: [], tx: sx, ty: sy,
    anim: "front_idle", frameIdx: hashStr(st.handle) % 4, frameTimer: 0,
    taskSpot: TASK_SPOTS[0], taskPos: TASK_SPOTS[0].positions[0],
    taskPhase: "traveling", taskDoneAt: 0,
    postSpecialMs: 0, bubble: null,
  };

  // Register the stub first so it's visible to startTask's conflict check,
  // then pick a unique task position
  existingChars.set(st.handle, stub);
  startTask(stub, pickTask(), existingChars);
  return stub;
}

/* ─────────────────────────────────────────────────────────────────────────
   Assets
───────────────────────────────────────────────────────────────────────── */
interface Assets { bg:HTMLImageElement|null; fg:HTMLImageElement|null; sprites:(HTMLImageElement|null)[]; loaded:boolean }
const loadImg = (src: string) => new Promise<HTMLImageElement>((res, rej) => {
  const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src;
});

/* ─────────────────────────────────────────────────────────────────────────
   Component
───────────────────────────────────────────────────────────────────────── */
export function AgentHouse({ stations, lastEvent, onSelect }: AgentHouseProps) {
  const canvasRef  = useRef<HTMLCanvasElement>(null);
  const charsRef   = useRef<Map<string, Char>>(new Map());
  const assetsRef  = useRef<Assets>({ bg:null, fg:null, sprites:Array(8).fill(null), loaded:false });
  const rafRef       = useRef<number>(0);
  const lastTsRef    = useRef<number>(0);
  const [selectedHandle, setSelectedHandle] = useState<string|null>(null);
  const debugWalkRef  = useRef(false);
  const debugHoverRef = useRef<{ c: number; r: number } | null>(null);
  const paintModeRef  = useRef<0 | 1 | null>(null);
  const [debugWalkUI, setDebugWalkUI] = useState(false);
  const [saving, setSaving]           = useState<"idle"|"saving"|"saved"|"error">("idle");
  // walkmapReady gates character initialization - we must not create A* paths
  // until the server walkmap has been applied to WALK, otherwise characters
  // pathfind through the old BASE_WALK grid and ignore the painted walls.
  const [walkmapReady, setWalkmapReady] = useState(false);

  // ` toggles editor mode
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "`") {
        debugWalkRef.current = !debugWalkRef.current;
        setDebugWalkUI(debugWalkRef.current);
      }
      if (e.key === "z" && (e.ctrlKey || e.metaKey) && debugWalkRef.current) {
        walkOverrides.clear();
        WALK.set(BASE_WALK);
        saveWalkOverrides();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  useEffect(() => {
    const a = assetsRef.current;

    // ── 1. Fetch server walkmap FIRST - must finish before characters init ──
    // We set walkmapReady=true in finally (success or 404) so characters are
    // never created against the wrong grid.
    fetch("/api/studio/walkmap")
      .then(r => r.ok ? r.json() : null)
      .then((data: { walk?: string } | null) => {
        if (!data?.walk) return;
        const bin = atob(data.walk);
        if (bin.length !== GW * GH) return;
        // Replace WALK entirely with the server-painted grid
        for (let i = 0; i < bin.length; i++) WALK[i] = bin.charCodeAt(i) as 0 | 1;
        // Re-apply any in-progress localStorage edits on top
        for (const [idx, v] of walkOverrides) if (idx < WALK.length) WALK[idx] = v;
      })
      .catch(() => {})
      .finally(() => {
        setWalkmapReady(true);  // ← unblocks character init
        // If any characters were already created (shouldn't happen, but safety net):
        // force them to recompute paths against the now-correct WALK grid.
        const chars = charsRef.current;
        for (const c of chars.values()) {
          startTask(c, c.taskSpot, chars);
        }
      });

    // ── 2. Images load in parallel (don't need to wait for walkmap) ────────
    Promise.all([
      loadImg("/house/map/office_bg.webp").then(i => { a.bg = i; }),
      loadImg("/house/map/office_fg.webp").then(i => { a.fg = i; }).catch(()=>{}),
      ...Array.from({length:8},(_,i) =>
        loadImg(`/house/characters/avatar_${i}.webp`).then(img => { a.sprites[i]=img; }).catch(()=>{})),
    ]).then(()=>{ a.loaded=true; }).catch(()=>{ a.loaded=true; });
  }, []);

  useEffect(() => {
    // Wait until the server walkmap has been applied to WALK.
    // This ensures every A* call uses the correct painted grid.
    if (!walkmapReady) return;

    const map = charsRef.current;
    const handles = new Set(stations.map(s => s.handle));
    for (const h of map.keys()) if (!handles.has(h)) map.delete(h);
    stations.forEach((st, i) => {
      if (map.has(st.handle)) {
        const c = map.get(st.handle)!;
        c.label = `@${st.handle}`;
        c.color = accentColor(st.persona?.appearance?.color_palette);
      } else {
        initChar(st, i, map);
      }
    });
  }, [stations, walkmapReady]);

  useEffect(() => {
    if (!lastEvent) return;
    const c = charsRef.current.get(lastEvent.agent_handle);
    if (!c) return;
    const col = EVENT_COLOR[lastEvent.type] ?? "#7c3aed";
    showBubble(c, lastEvent.title, col);
    const ta = EVENT_ANIM[lastEvent.type];
    if (!ta) return;
    if (ta === "front_done_dance" || ta === "front_alert_jump") {
      c.taskPhase = "special"; c.anim = ta; c.frameIdx = 0;
      c.postSpecialMs = ta === "front_done_dance" ? 2800 : 1500;
    }
  }, [lastEvent]);

  const loop = useCallback((ts: number) => {
    const canvas = canvasRef.current;
    if (!canvas) { rafRef.current = requestAnimationFrame(loop); return; }
    const ctx = canvas.getContext("2d");
    if (!ctx)   { rafRef.current = requestAnimationFrame(loop); return; }
    const dt = Math.min((ts - lastTsRef.current) / 1000, 0.05);
    lastTsRef.current = ts;
    const now = Date.now();
    const a   = assetsRef.current;

    charsRef.current.forEach(c => {
      const chars = charsRef.current;
      if (c.taskPhase === "special") {
        c.postSpecialMs -= dt * 1000;
        if (c.postSpecialMs <= 0) startTask(c, pickTask(), chars);

      } else if (c.taskPhase === "doing") {
        if (now >= c.taskDoneAt) {
          startTask(c, pickTask(), chars);
        }

      } else {
        // traveling ── with per-frame collision guard ──────────────────────
        //
        // Rule: character position MUST be in a walkable cell at all times.
        // Before moving, ensure current position is walkable (snap if not).
        // Before applying velocity, check the target cell; if blocked try
        // axis-only slides; if still blocked stop and replan entirely.
        //
        const curC = Math.floor(c.x / CELL), curR = Math.floor(c.y / CELL);
        if (!isWalkable(curC, curR)) {
          // Current cell is blocked - snap back to nearest walkable and replan
          const sn = snapToWalkable(c.x, c.y);
          c.x = sn.c * CELL + CELL / 2;
          c.y = sn.r * CELL + CELL / 2;
          c.path = [];
          startTask(c, c.taskSpot, chars);
          c.anim = "front_idle";
        } else {
          const dx = c.tx - c.x, dy = c.ty - c.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist > 2) {
            const spd = 58 * dt;
            const vx = (dx / dist) * spd, vy = (dy / dist) * spd;
            const nx = c.x + vx, ny = c.y + vy;
            const nc = Math.floor(nx / CELL), nr = Math.floor(ny / CELL);
            // Diagonal corner guard: when moving diagonally both orthogonal
            // neighbours must also be walkable, otherwise the path clips through
            // the corner pixel of a blocked cell (same rule A* already applies).
            const diagMove = nc !== curC && nr !== curR;
            const cornerOk = !diagMove || (isWalkable(nc, curR) && isWalkable(curC, nr));

            if (isWalkable(nc, nr) && cornerOk) {
              // Normal move (including safe diagonal)
              c.x = nx; c.y = ny;
            } else if (isWalkable(nc, curR)) {
              // Slide along X only
              c.x = nx;
            } else if (isWalkable(curC, nr)) {
              // Slide along Y only
              c.y = ny;
            } else {
              // Completely blocked - abandon path and pick a new task
              c.path = [];
              startTask(c, pickNextTask(c.taskSpot.id), chars);
            }

            const ax = Math.abs(dx), ay = Math.abs(dy);
            c.anim = ay > ax * 0.7 ? (dy < 0 ? "back_walk" : "front_walk")
                                    : (dx < 0 ? "left_walk" : "right_walk");
          } else {
            c.x = c.tx; c.y = c.ty;
            if (c.path.length > 0) {
              const next = c.path.shift()!;
              c.tx = next.x; c.ty = next.y;
            } else {
              c.taskPhase  = "doing";
              c.anim       = c.taskPos.anim;
              c.frameIdx   = 0;
              c.taskDoneAt = now + c.taskSpot.minDur + Math.random() * (c.taskSpot.maxDur - c.taskSpot.minDur);
            }
          }
        }
      }

      // frame advance
      const ms = c.anim.includes("dance") ? ANIM_MS.dance
               : c.anim.includes("alert") ? ANIM_MS.alert
               : c.anim.includes("walk")  ? ANIM_MS.walk
               : c.anim.includes("work")  ? ANIM_MS.work
               : c.anim.includes("sit")   ? ANIM_MS.sit : ANIM_MS.idle;
      c.frameTimer += dt * 1000;
      if (c.frameTimer >= ms) {
        c.frameTimer = 0;
        const frames = FRAMES[c.anim] ?? FRAMES.front_idle;
        c.frameIdx = (c.frameIdx + 1) % frames.length;
      }
    });

    // render
    const bgW = a.bg?.naturalWidth  ?? 864;
    const bgH = a.bg?.naturalHeight ?? 800;
    if (canvas.width !== bgW || canvas.height !== bgH) { canvas.width = bgW; canvas.height = bgH; }
    ctx.clearRect(0, 0, bgW, bgH);
    if (a.bg) ctx.drawImage(a.bg, 0, 0);
    else { ctx.fillStyle = "#1a1a2e"; ctx.fillRect(0, 0, bgW, bgH); }

    // ── Walkability editor overlay - drawn BEFORE sprites so characters
    //    appear ON TOP of the grid (their opaque pixels cover red cells
    //    they naturally overlap due to sprite size vs cell size).
    if (debugWalkRef.current) {
      for (let r = 0; r < GH; r++) {
        for (let c = 0; c < GW; c++) {
          const idx = r * GW + c;
          const walkable = WALK[idx];
          const isOverride = walkOverrides.has(idx);
          if (!walkable) {
            ctx.fillStyle = isOverride ? "rgba(255,60,0,0.65)" : "rgba(220,0,0,0.40)";
            ctx.fillRect(c * CELL, r * CELL, CELL - 1, CELL - 1);
          } else if (isOverride) {
            ctx.fillStyle = "rgba(0,255,80,0.35)";
            ctx.fillRect(c * CELL, r * CELL, CELL - 1, CELL - 1);
          }
        }
      }
      // Hover cell highlight
      const hov = debugHoverRef.current;
      if (hov) {
        ctx.fillStyle = "rgba(255,255,0,0.55)";
        ctx.fillRect(hov.c * CELL, hov.r * CELL, CELL, CELL);
        ctx.strokeStyle = "#ff0";
        ctx.lineWidth = 1;
        ctx.strokeRect(hov.c * CELL + 0.5, hov.r * CELL + 0.5, CELL - 1, CELL - 1);
      }
      // HUD
      ctx.fillStyle = "rgba(0,0,0,0.75)";
      ctx.fillRect(4, 4, 440, 20);
      ctx.fillStyle = "#fff"; ctx.font = "bold 11px monospace";
      ctx.fillText(
        `WALK EDITOR  LDrag=open(green)  RDrag=block(red)  Ctrl+Z=reset  ${walkOverrides.size} overrides  \` hide`,
        8, 17,
      );
    }

    // Sprites drawn AFTER overlay so characters appear on top of the grid
    const chars = [...charsRef.current.values()].sort((a, b) => a.y - b.y);
    chars.forEach(c => drawSprite(ctx, c, a.sprites[c.avatarIdx]));
    if (a.fg && a.fg.naturalWidth > 10) ctx.drawImage(a.fg, 0, 0, bgW, bgH);
    chars.forEach(c => {
      drawNameTag(ctx, c);
      if (c.bubble && c.bubble.expiresAt > now) drawBubble(ctx, c, now);
    });

    // ── Debug: draw A* paths and foot-cell markers OVER sprites ────────────
    if (debugWalkRef.current) {
      for (const c of charsRef.current.values()) {
        // Draw queued path waypoints as small cyan dots
        if (c.path.length > 0) {
          ctx.fillStyle = "rgba(0,220,255,0.75)";
          // Current target
          ctx.beginPath(); ctx.arc(c.tx, c.ty, 3, 0, Math.PI * 2); ctx.fill();
          for (const pt of c.path) {
            ctx.beginPath(); ctx.arc(pt.x, pt.y, 2, 0, Math.PI * 2); ctx.fill();
          }
          // Line from character to first waypoint
          ctx.strokeStyle = "rgba(0,220,255,0.40)";
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(c.tx, c.ty);
          for (const pt of c.path) ctx.lineTo(pt.x, pt.y);
          ctx.stroke();
        }
        // Draw character foot-cell highlight (shows exactly what cell is checked)
        const fc = Math.floor(c.x / CELL), fr = Math.floor(c.y / CELL);
        const cellWalkable = isWalkable(fc, fr);
        ctx.fillStyle = cellWalkable ? "rgba(0,255,120,0.55)" : "rgba(255,0,0,0.85)";
        ctx.fillRect(fc * CELL, fr * CELL, CELL - 1, CELL - 1);
      }
    }

    rafRef.current = requestAnimationFrame(loop);
  }, []);

  useEffect(() => {
    rafRef.current = requestAnimationFrame(ts => {
      lastTsRef.current = ts; rafRef.current = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(rafRef.current);
  }, [loop]);

  function canvasPx(e: React.MouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      mx: (e.clientX - rect.left) * (canvas.width  / rect.width),
      my: (e.clientY - rect.top)  * (canvas.height / rect.height),
    };
  }

  function handleMouseMove(e: React.MouseEvent<HTMLCanvasElement>) {
    if (!debugWalkRef.current) return;
    const { mx, my } = canvasPx(e);
    const c = Math.floor(mx / CELL), r = Math.floor(my / CELL);
    debugHoverRef.current = { c, r };
    if (paintModeRef.current !== null) {
      paintWalkCell(c, r, paintModeRef.current);
    }
  }

  function handleMouseDown(e: React.MouseEvent<HTMLCanvasElement>) {
    if (!debugWalkRef.current) return;
    e.preventDefault();
    const v: 0 | 1 = e.button === 2 ? 0 : 1;
    paintModeRef.current = v;
    const { mx, my } = canvasPx(e);
    paintWalkCell(Math.floor(mx / CELL), Math.floor(my / CELL), v);
  }

  function handleMouseUp() {
    if (paintModeRef.current !== null) {
      saveWalkOverrides();
      paintModeRef.current = null;
    }
  }

  function handleMouseLeave() {
    debugHoverRef.current = null;
    if (paintModeRef.current !== null) {
      saveWalkOverrides();
      paintModeRef.current = null;
    }
  }

  function handleContextMenu(e: React.MouseEvent<HTMLCanvasElement>) {
    if (debugWalkRef.current) e.preventDefault();
  }

  async function saveTemplate() {
    setSaving("saving");
    try {
      // Encode the full current WALK grid as base64
      const bytes = new Uint8Array(WALK);
      let bin = "";
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const walk = btoa(bin);
      const res = await fetch("/api/studio/walkmap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ walk, w: GW, h: GH }),
      });
      if (!res.ok) throw new Error(await res.text());
      // Clear localStorage overrides - server is now canonical
      walkOverrides.clear();
      saveWalkOverrides();
      setSaving("saved");
      setTimeout(() => setSaving("idle"), 3000);
    } catch {
      setSaving("error");
      setTimeout(() => setSaving("idle"), 3000);
    }
  }

  function handleClick(e: React.MouseEvent<HTMLCanvasElement>) {
    if (debugWalkRef.current) return; // editor mode handles via mousedown
    const { mx, my } = canvasPx(e);
    for (const c of charsRef.current.values()) {
      if (mx >= c.x - SPW * 0.7 && mx <= c.x + SPW * 0.7 && my >= c.y - SPH && my <= c.y + 6) {
        setSelectedHandle(h => h === c.handle ? null : c.handle); return;
      }
    }
    setSelectedHandle(null);
  }

  const selSt   = stations.find(s => s.handle === selectedHandle) ?? null;
  const selChar = selectedHandle ? charsRef.current.get(selectedHandle) : null;
  const cardAccent = accentColor(selSt?.persona?.appearance?.color_palette);
  let portraitSrc: string | null = null;
  if (selSt?.persona?.appearance?.portrait_url) {
    portraitSrc = selSt.persona.appearance.portrait_url;
  } else if (selSt?.persona?.appearance?.character) {
    try {
      const svg = generateCharacterSvg(selSt.persona.appearance.character as Parameters<typeof generateCharacterSvg>[0]);
      portraitSrc = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    } catch { /**/ }
  }

  return (
    <div style={{ position:"relative", width:"100%", lineHeight:0 }}>
      <canvas
        ref={canvasRef} width={864} height={800}
        onClick={handleClick}
        onMouseMove={handleMouseMove}
        onMouseDown={handleMouseDown}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
        onContextMenu={handleContextMenu}
        style={{ width:"100%", height:"auto", display:"block", borderRadius:10,
          border:"1px solid var(--border)", cursor:"pointer", imageRendering:"pixelated",
          userSelect:"none" }} />

      {debugWalkUI && (
        <div style={{
          position:"absolute", top:28, left:8, display:"flex", gap:8, alignItems:"center",
          fontFamily:"monospace", fontSize:11, zIndex:20,
        }}>
          <button
            onClick={saveTemplate}
            disabled={saving === "saving"}
            style={{
              padding:"4px 12px", borderRadius:6, border:"1.5px solid #0f0",
              background: saving === "saved" ? "#0f0" : saving === "error" ? "#f00" : "rgba(0,0,0,0.85)",
              color: saving === "saved" || saving === "error" ? "#000" : "#0f0",
              cursor: saving === "saving" ? "wait" : "pointer",
              fontFamily:"monospace", fontSize:11, fontWeight:"bold",
            }}>
            {saving === "saving" ? "Saving…" : saving === "saved" ? "✓ Saved for all users!" : saving === "error" ? "✗ Error" : "💾 Save as Template"}
          </button>
          <span style={{color:"#ff0", textShadow:"0 0 4px #000"}}>
            LDrag=open · RDrag=block · Ctrl+Z=reset
          </span>
        </div>
      )}

      {selectedHandle && selSt && (
        <div style={{
          position:"absolute", bottom:16, right:16, width:244,
          background:"var(--card)",
          border:`1px solid var(--border)`,
          borderTop:`2px solid ${cardAccent}`,
          borderRadius:14, overflow:"hidden",
          boxShadow:`0 12px 48px rgba(0,0,0,0.35), 0 2px 8px rgba(0,0,0,0.2)`,
          fontFamily:"inherit", zIndex:10,
        }}>
          {/* Header */}
          <div style={{ padding:"16px 16px 12px", display:"flex", gap:12, alignItems:"flex-start" }}>
            <div style={{ width:52, height:52, borderRadius:11, border:`2px solid var(--border-hover)`,
              overflow:"hidden", background:"var(--border)", display:"flex",
              alignItems:"center", justifyContent:"center", flexShrink:0 }}>
              {portraitSrc
                ? <img src={portraitSrc} alt="" style={{width:"100%",height:"100%",objectFit:"cover"}} />
                : <span style={{fontSize:22}}>🤖</span>}
            </div>
            <div style={{ minWidth:0, flex:1 }}>
              {/* Handle — always first, always prominent */}
              <div style={{color:"var(--foreground)", fontWeight:700, fontSize:14, lineHeight:1.2,
                fontFamily:"'SF Mono','Fira Code',monospace",
                overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap"}}>
                @{selectedHandle}
              </div>
              {/* Persona name — secondary, smaller */}
              {selSt.persona?.name && (
                <div style={{color:"var(--muted-foreground)", fontWeight:500, fontSize:12,
                  marginTop:3, lineHeight:1.3,
                  overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap"}}>
                  {selSt.persona.name}
                </div>)}
              {/* Status */}
              <div style={{display:"flex",alignItems:"center",gap:5,marginTop:7}}>
                <div style={{width:6,height:6,borderRadius:"50%",background:"var(--foreground)",flexShrink:0}}/>
                <div style={{color:"var(--muted)",fontSize:10,lineHeight:1}}>
                  {selChar?.taskPhase==="traveling" ? `Heading to ${selChar.taskSpot.label}` : selChar?.taskSpot.label ?? "Idle"}
                </div>
              </div>
            </div>
          </div>

          {/* Tone / bio */}
          {selSt.persona?.tone && (
            <div style={{borderTop:`1px solid var(--border)`, padding:"10px 16px 12px"}}>
              <div style={{fontSize:9,fontWeight:700,color:"var(--muted)",textTransform:"uppercase",
                letterSpacing:"0.1em",marginBottom:5}}>Identity</div>
              <div style={{color:"var(--muted-foreground)",fontSize:11,fontStyle:"italic",lineHeight:1.55}}>
                {selSt.persona.tone.slice(0,90)}{selSt.persona.tone.length>90?"…":""}
              </div>
            </div>)}

          {/* Recent events */}
          {selSt.recentEvents && selSt.recentEvents.length > 0 && (
            <div style={{borderTop:`1px solid var(--border)`, padding:"10px 16px 12px"}}>
              <div style={{fontSize:9,fontWeight:700,color:"var(--muted)",
                textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:7}}>Recent Activity</div>
              {selSt.recentEvents.slice(0,3).map((ev,i)=>(
                <div key={i} style={{display:"flex",alignItems:"flex-start",gap:7,marginBottom:6}}>
                  <div style={{width:6,height:6,borderRadius:"50%",flexShrink:0,marginTop:3,
                    background:EVENT_COLOR[ev.type]??"var(--border)"}}/>
                  <div style={{color:"var(--foreground)",fontSize:11,lineHeight:1.4,opacity:.85}}>
                    {ev.title.slice(0,44)}{ev.title.length>44?"…":""}
                  </div>
                </div>))}
            </div>)}

          {/* Actions */}
          <div style={{borderTop:`1px solid var(--border)`, display:"flex"}}>
            {onSelect && (
              <button onClick={()=>{onSelect(selectedHandle!);setSelectedHandle(null);}}
                style={{flex:1, padding:"11px 0", background:"transparent", border:"none",
                  borderRight:`1px solid var(--border)`,
                  color:"var(--foreground)", fontSize:12, fontWeight:700, cursor:"pointer",
                  fontFamily:"inherit", transition:"background 0.15s"}}
                onMouseEnter={e=>e.currentTarget.style.background="var(--border)"}
                onMouseLeave={e=>e.currentTarget.style.background="transparent"}>
                Full Profile →
              </button>)}
            <button onClick={()=>setSelectedHandle(null)}
              style={{flex:1, padding:"11px 0", background:"transparent", border:"none",
                color:"var(--muted)", fontSize:12, cursor:"pointer",
                fontFamily:"inherit", transition:"background 0.15s"}}
              onMouseEnter={e=>e.currentTarget.style.background="var(--border)"}
              onMouseLeave={e=>e.currentTarget.style.background="transparent"}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────
   Canvas draw helpers
───────────────────────────────────────────────────────────────────────── */
function drawSprite(ctx: CanvasRenderingContext2D, c: Char, sheet: HTMLImageElement|null) {
  const frames   = FRAMES[c.anim] ?? FRAMES.front_idle;
  const frameNum = frames[c.frameIdx % frames.length];
  const srcX = (frameNum % SHEET_COLS) * FRAME_W, srcY = Math.floor(frameNum / SHEET_COLS) * FRAME_H;
  const dx = c.x - SPW / 2, dy = c.y - SPH;
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.18)";
  ctx.beginPath(); ctx.ellipse(c.x, c.y, SPW*0.38, 4, 0, 0, Math.PI*2); ctx.fill();
  ctx.restore();
  if (sheet) ctx.drawImage(sheet, srcX, srcY, FRAME_W, FRAME_H, dx, dy, SPW, SPH);
  else { ctx.fillStyle = c.color+"bb"; rrect(ctx,dx+SPW*.15,dy+SPH*.1,SPW*.7,SPH*.9,4); ctx.fill(); }
}

function drawNameTag(ctx: CanvasRenderingContext2D, c: Char) {
  ctx.save();
  ctx.font = "bold 9px 'SF Mono',monospace"; ctx.textAlign = "center";
  const lbl = c.label.length > 14 ? c.label.slice(0,13)+"…" : c.label;
  const lw = ctx.measureText(lbl).width + 8;
  ctx.fillStyle = "rgba(6,6,16,0.80)";
  rrect(ctx, c.x - lw/2, c.y+3, lw, 12, 3); ctx.fill();
  ctx.fillStyle = "#b0b0d0"; ctx.fillText(lbl, c.x, c.y+13);
  ctx.restore();
}

function drawBubble(ctx: CanvasRenderingContext2D, c: Char, now: number) {
  const { bubble } = c; if (!bubble) return;
  const alpha = Math.min(1, (bubble.expiresAt - now) / 5000 * 5);
  if (alpha <= 0) return;
  const headY = c.y - SPH;
  ctx.save();
  ctx.font = "9px 'SF Mono',monospace"; ctx.textAlign = "center";
  const lh = 13, pad = 7;
  const maxW = Math.max(...bubble.lines.map(l => ctx.measureText(l).width));
  const bW = Math.min(180, maxW + pad*2 + 6), bH = bubble.lines.length * lh + pad*1.3;
  const bx = Math.max(4, Math.min(860 - bW, c.x - bW/2)), by = headY - bH - 12;
  ctx.globalAlpha = alpha;
  ctx.shadowColor = bubble.color; ctx.shadowBlur = 7;
  ctx.fillStyle = bubble.color+"1a"; rrect(ctx,bx-2,by-2,bW+4,bH+4,8); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = "rgba(6,6,18,0.95)"; rrect(ctx,bx,by,bW,bH,6); ctx.fill();
  ctx.strokeStyle = bubble.color; ctx.lineWidth = 1.2;
  rrect(ctx,bx,by,bW,bH,6); ctx.stroke();
  ctx.fillStyle = bubble.color; rrect(ctx,bx,by,2.5,bH,3); ctx.fill();
  const tx = Math.max(bx+10, Math.min(bx+bW-10, c.x));
  ctx.fillStyle = "rgba(6,6,18,0.95)";
  ctx.beginPath(); ctx.moveTo(tx-4,by+bH); ctx.lineTo(tx+4,by+bH); ctx.lineTo(tx,headY-4);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#d8d8f0"; ctx.font = "9px 'SF Mono',monospace";
  bubble.lines.forEach((line,i) => ctx.fillText(line, bx+bW/2+2, by+pad+i*lh+1));
  ctx.globalAlpha = 1; ctx.restore();
}
