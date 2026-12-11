/**
 * Holiday overlay. Hidden until the Christmas theme is on.
 * Ornaments stay in the margins. The sign-in panel uses a rendered
 * still of glossy ornaments on red. Snow and pines stay on the rail
 * and the form.
 */

import type { CSSProperties } from "react";

const BULBS = ["#d0121c", "#ffffff", "#1f8a4c", "#ffd5d8", "#fff", "#0f6b3c"];

type Point = { x: number; y: number; sag: boolean };
type Flake = { left: string; size: number; dur: string; delay: string; drift: string };

function lightPoints(width: number, step: number, yHigh: number, yLow: number): Point[] {
  const raw = Math.max(2, Math.round(width / step));
  const n = raw % 2 === 0 ? raw : raw + 1;
  const points: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const sag = i % 2 === 1;
    points.push({ x: (width * i) / n, y: sag ? yLow : yHigh, sag });
  }
  return points;
}

function wirePath(points: Point[]): string {
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i += 2) {
    const ctrl = points[i];
    const end = points[i + 1];
    d += ` Q ${ctrl.x.toFixed(1)} ${ctrl.y.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  }
  return d;
}

function LightCord({
  width,
  step,
  yHigh,
  yLow,
  bulb,
  delay,
}: {
  width: number;
  step: number;
  yHigh: number;
  yLow: number;
  bulb: number;
  delay: number;
}) {
  const points = lightPoints(width, step, yHigh, yLow);
  const d = wirePath(points);
  return (
    <g className="xmas-cord">
      <path d={d} fill="none" stroke="#0e3d22" strokeWidth={bulb * 0.72} strokeLinecap="round" />
      <path d={d} fill="none" stroke="#3ecf73" strokeWidth={bulb * 0.4} strokeLinecap="round" />
      {points.map((point, index) => {
        const drop = point.sag ? bulb * 2.15 : bulb * 1.35;
        const color = BULBS[index % BULBS.length];
        const cy = point.y + drop;
        return (
          <g key={index} className="xmas-bulb" style={{ animationDelay: `${(index * delay).toFixed(2)}s` }}>
            <line
              x1={point.x}
              y1={point.y}
              x2={point.x}
              y2={point.y + drop * 0.42}
              stroke="#146c3a"
              strokeWidth={Math.max(1.2, bulb * 0.28)}
              strokeLinecap="round"
            />
            <circle className="xmas-bulb-glow" cx={point.x} cy={cy} r={bulb * 1.7} fill={color} />
            <circle cx={point.x} cy={cy} r={bulb} fill={color} />
            <circle cx={point.x - bulb * 0.28} cy={cy - bulb * 0.32} r={bulb * 0.28} fill="#fff" opacity="0.9" />
          </g>
        );
      })}
    </g>
  );
}

function Pine({ x, base, h, w, fill }: { x: number; base: number; h: number; w: number; fill: string }) {
  const top = base - h;
  return (
    <g fill={fill}>
      <polygon points={`${x},${top} ${x - w * 0.36},${top + h * 0.36} ${x + w * 0.36},${top + h * 0.36}`} />
      <polygon points={`${x},${top + h * 0.18} ${x - w * 0.66},${top + h * 0.64} ${x + w * 0.66},${top + h * 0.64}`} />
      <polygon points={`${x},${top + h * 0.4} ${x - w},${base} ${x + w},${base}`} />
    </g>
  );
}

const RAIL_PINES: { x: number; h: number; w: number; fill: string }[] = [
  { x: 18, h: 70, w: 16, fill: "#1f8a4c" },
  { x: 52, h: 96, w: 20, fill: "#146c3a" },
  { x: 90, h: 64, w: 14, fill: "#0f6b3c" },
  { x: 128, h: 110, w: 22, fill: "#0c5530" },
  { x: 168, h: 78, w: 16, fill: "#188a48" },
  { x: 206, h: 102, w: 20, fill: "#0f6b3c" },
  { x: 246, h: 68, w: 15, fill: "#146c3a" },
  { x: 28, h: 130, w: 26, fill: "#0a4630" },
  { x: 78, h: 148, w: 30, fill: "#083c28" },
  { x: 132, h: 122, w: 24, fill: "#0c5034" },
  { x: 186, h: 156, w: 32, fill: "#073424" },
  { x: 240, h: 136, w: 28, fill: "#0a4630" },
];

const FORM_PINES: { x: number; h: number; w: number; fill: string }[] = [
  { x: 12, h: 70, w: 16, fill: "#eadfdf" },
  { x: 48, h: 96, w: 20, fill: "#e3d6d6" },
  { x: 90, h: 64, w: 14, fill: "#efe4e4" },
  { x: 132, h: 110, w: 22, fill: "#dccfcf" },
  { x: 176, h: 78, w: 16, fill: "#e6d9d9" },
  { x: 218, h: 102, w: 20, fill: "#d5c6c6" },
  { x: 262, h: 68, w: 15, fill: "#eadfdf" },
  { x: 24, h: 128, w: 26, fill: "#c9b4b6" },
  { x: 78, h: 146, w: 30, fill: "#bfa8aa" },
  { x: 136, h: 120, w: 24, fill: "#d0bcbe" },
  { x: 190, h: 154, w: 32, fill: "#b39a9c" },
  { x: 248, h: 132, w: 28, fill: "#c4b0b2" },
  { x: 8, h: 112, w: 24, fill: "#a89092" },
  { x: 58, h: 160, w: 34, fill: "#9c8486" },
  { x: 116, h: 136, w: 28, fill: "#a38c8e" },
  { x: 174, h: 168, w: 36, fill: "#8f787a" },
  { x: 232, h: 144, w: 30, fill: "#9a8284" },
  { x: 290, h: 152, w: 32, fill: "#8f787a" },
];

function flakeStyle(flake: Flake): CSSProperties {
  return {
    left: flake.left,
    ["--s" as string]: `${flake.size}px`,
    ["--dur" as string]: flake.dur,
    ["--delay" as string]: flake.delay,
    ["--drift" as string]: flake.drift,
  };
}

function Flakes({ rows, className }: { rows: Flake[]; className: string }) {
  return (
    <div className={className} aria-hidden="true">
      {rows.map((flake) => (
        <span key={`${flake.left}-${flake.delay}`} className="xmas-flake" style={flakeStyle(flake)} />
      ))}
    </div>
  );
}

const PAGE_FLAKES: Flake[] = [
  { left: "6%", size: 8, dur: "14s", delay: "0s", drift: "18px" },
  { left: "16%", size: 6, dur: "18s", delay: "-4s", drift: "-12px" },
  { left: "28%", size: 11, dur: "16s", delay: "-9s", drift: "14px" },
  { left: "40%", size: 7, dur: "13s", delay: "-2s", drift: "-16px" },
  { left: "52%", size: 9, dur: "17s", delay: "-7s", drift: "12px" },
  { left: "64%", size: 6, dur: "15s", delay: "-11s", drift: "-10px" },
  { left: "76%", size: 10, dur: "19s", delay: "-5s", drift: "20px" },
  { left: "88%", size: 7, dur: "14.5s", delay: "-8s", drift: "-14px" },
  { left: "22%", size: 8, dur: "21s", delay: "-13s", drift: "8px" },
  { left: "58%", size: 11, dur: "20s", delay: "-6s", drift: "-18px" },
  { left: "94%", size: 6, dur: "16.5s", delay: "-3s", drift: "10px" },
];

const RAIL_FLAKES: Flake[] = [
  { left: "12%", size: 3, dur: "7.5s", delay: "0s", drift: "6px" },
  { left: "38%", size: 4, dur: "9s", delay: "-3s", drift: "-8px" },
  { left: "62%", size: 3, dur: "8s", delay: "-5.5s", drift: "5px" },
  { left: "84%", size: 4, dur: "10s", delay: "-1.5s", drift: "-6px" },
  { left: "24%", size: 3, dur: "11s", delay: "-8s", drift: "7px" },
  { left: "72%", size: 3, dur: "8.6s", delay: "-6s", drift: "-4px" },
];

const LOGIN_FLAKES: Flake[] = [
  { left: "12%", size: 8, dur: "11s", delay: "0s", drift: "16px" },
  { left: "28%", size: 5, dur: "14s", delay: "-4s", drift: "-12px" },
  { left: "46%", size: 7, dur: "12s", delay: "-7s", drift: "18px" },
  { left: "63%", size: 5, dur: "15s", delay: "-2s", drift: "-8px" },
  { left: "78%", size: 9, dur: "13s", delay: "-9s", drift: "14px" },
  { left: "91%", size: 6, dur: "16s", delay: "-5s", drift: "-16px" },
];

function Bauble({ cx, cy, r, fill }: { cx: number; cy: number; r: number; fill: string }) {
  return (
    <g>
      <path d={`M ${cx} ${cy - r * 1.55} v ${r * 0.42}`} stroke="#146c3a" strokeWidth={Math.max(1.1, r * 0.12)} />
      <rect x={cx - r * 0.28} y={cy - r * 1.22} width={r * 0.56} height={r * 0.28} rx={r * 0.08} fill="#fff" />
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill={fill}
        stroke={fill === "#fff" || fill === "#ffd5d8" ? "#9b1b24" : "none"}
        strokeWidth={fill === "#fff" || fill === "#ffd5d8" ? Math.max(3.8, r * 0.5) : 0}
      />
      <circle cx={cx - r * 0.32} cy={cy - r * 0.34} r={r * 0.22} fill="#fff" opacity="0.9" />
    </g>
  );
}

function Holly({ x, y, flip = false }: { x: number; y: number; flip?: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${flip ? -1 : 1} 1)`}>
      <path d="M0 2 C 8 -8 18 0 12 10 C 20 8 16 20 6 14 C 4 22 -8 16 -2 8 C -10 4 -6 -6 0 2 Z" fill="#146c3a" />
      <circle cx="4" cy="8" r="2.1" fill="#d0121c" />
      <circle cx="8" cy="11" r="1.7" fill="#fff" />
      <circle cx="2" cy="12" r="1.6" fill="#ffd5d8" />
    </g>
  );
}

/** Red stage for the left sign-in panel. The lower left stays open for the mark. */
export function LoginScene() {
  return (
    <div className="login-scene" aria-hidden="true">
      <img src="/brand/login-xmas.jpg" alt="" />
    </div>
  );
}

/** A sprig in the corner of the white sign-in form. */
export function FormSprig() {
  return (
    <div className="login-sprig" aria-hidden="true">
      <svg viewBox="0 0 90 72">
        <Holly x={18} y={14} />
        <Bauble cx={64} cy={36} r={14} fill="#d0121c" />
      </svg>
    </div>
  );
}

const RAIL_BAUBLES = ["#fff", "#ffd5d8", "#fff"];

/** Baubles in the rail. A column while it is narrow, a top row once it opens. */
export function RailDress() {
  return (
    <div className="rail-dress" aria-hidden="true">
      <div className="rail-baubles">
        {RAIL_BAUBLES.map((fill, index) => (
          <svg key={`${fill}-${index}`} viewBox="0 0 36 36">
            <Bauble cx={18} cy={20} r={8} fill={fill} />
          </svg>
        ))}
      </div>
    </div>
  );
}

const SWAG: Array<{ left: string; fill: string; holly?: boolean }> = [
  { left: "34%", fill: "#fff" },
  { left: "40%", fill: "#d0121c" },
  { left: "46%", fill: "#ffd5d8" },
  { left: "52%", fill: "#1f8a4c" },
  { left: "58%", fill: "#fff" },
  { left: "64%", fill: "#146c3a", holly: true },
];

const EDGE: Array<{ top: string; fill: string; holly?: boolean }> = [
  { top: "6%", fill: "#fff" },
  { top: "22%", fill: "#d0121c" },
  { top: "40%", fill: "#ffd5d8" },
  { top: "58%", fill: "#fff" },
  { top: "76%", fill: "#1f8a4c" },
  { top: "90%", fill: "#146c3a", holly: true },
];

/** Ornaments in the page padding. They do not change the layout. */
export function PageOrnaments() {
  return (
    <div className="page-ornaments" aria-hidden="true">
      <div className="page-swag">
        {SWAG.map((item) => (
          <svg key={item.left} viewBox="0 0 36 36" style={{ left: item.left }}>
            {item.holly ? <Holly x={18} y={8} /> : <Bauble cx={18} cy={20} r={8} fill={item.fill} />}
          </svg>
        ))}
      </div>
      <div className="page-edge">
        {EDGE.map((item) => (
          <svg key={item.top} viewBox="0 0 36 36" style={{ top: item.top }}>
            {item.holly ? <Holly x={16} y={6} /> : <Bauble cx={18} cy={20} r={8} fill={item.fill} />}
          </svg>
        ))}
      </div>
    </div>
  );
}

export function HolidayLights({ wide = false }: { wide?: boolean }) {
  const width = wide ? 1600 : 1200;
  const height = wide ? 128 : 96;
  return (
    <div className={wide ? "login-lights" : "xmas-lights"} aria-hidden="true">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMin meet">
        <LightCord
          width={width}
          step={wide ? 160 : 92}
          yHigh={wide ? 12 : 14}
          yLow={wide ? 42 : 34}
          bulb={wide ? 16 : 7.5}
          delay={0.12}
        />
      </svg>
    </div>
  );
}

export function HolidaySnow() {
  return <Flakes rows={PAGE_FLAKES} className="xmas-snow" />;
}

export function RailSnow() {
  return <Flakes rows={RAIL_FLAKES} className="rail-snow" />;
}

export function LoginSnow() {
  return <Flakes rows={LOGIN_FLAKES} className="login-xmas" />;
}

export function RailForest() {
  return (
    <div className="rail-forest" aria-hidden="true">
      <svg viewBox="0 0 280 180" preserveAspectRatio="xMidYMax slice">
        {RAIL_PINES.map((tree) => (
          <Pine key={`${tree.x}-${tree.h}`} x={tree.x} base={180} h={tree.h} w={tree.w} fill={tree.fill} />
        ))}
      </svg>
    </div>
  );
}

export function LoginPines() {
  return (
    <div className="login-pines" aria-hidden="true">
      <svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMax slice">
        {FORM_PINES.map((tree) => (
          <Pine key={`${tree.x}-${tree.h}`} x={tree.x} base={180} h={tree.h} w={tree.w} fill={tree.fill} />
        ))}
      </svg>
    </div>
  );
}
