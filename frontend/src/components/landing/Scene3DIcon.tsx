"use client";

import { useEffect, useRef } from "react";

export type Mini3DVariant = "globe" | "prism" | "bars" | "layers";

function projectPoint(
  x: number,
  y: number,
  z: number,
  ax: number,
  ay: number,
  scaleFactor: number,
  center: number,
) {
  const cosY = Math.cos(ay);
  const sinY = Math.sin(ay);
  const cosX = Math.cos(ax);
  const sinX = Math.sin(ax);

  const x1 = x * cosY - z * sinY;
  const z1 = x * sinY + z * cosY;
  const y2 = y * cosX - z1 * sinX;
  const z2 = y * sinX + z1 * cosX;

  const p = 2.8 / (3.9 - z2);
  return {
    sx: center + x1 * scaleFactor * p,
    sy: center + y2 * scaleFactor * p,
    z: z2,
  };
}

/**
 * Interactive animated 3D wireframe/solid geometry badge for capability & step cards.
 * Replaces flat 2D icons with rotating 3D metallic Gold & Emerald forms.
 */
export function Scene3DIcon({
  variant,
  size = 64,
}: {
  variant: Mini3DVariant;
  size?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoveredRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let angleY = 0.6;
    let angleX = 0.45;
    let frameId = 0;
    let visible = true;

    const draw = () => {
      ctx.clearRect(0, 0, size, size);
      const c = size / 2;
      const r = size * 0.34;

      // Ambient warm gold glow behind 3D form
      const glow = ctx.createRadialGradient(c, c, 2, c, c, size * 0.48);
      glow.addColorStop(0, "rgba(198, 161, 91, 0.34)");
      glow.addColorStop(0.55, "rgba(36, 100, 72, 0.22)");
      glow.addColorStop(1, "rgba(13, 25, 18, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(c, c, size * 0.48, 0, Math.PI * 2);
      ctx.fill();

      if (variant === "prism") {
        // Rotating 3D wire/glass cube + inner octahedron core
        const pts = [
          [-0.75, -0.75, -0.75],
          [0.75, -0.75, -0.75],
          [0.75, 0.75, -0.75],
          [-0.75, 0.75, -0.75],
          [-0.75, -0.75, 0.75],
          [0.75, -0.75, 0.75],
          [0.75, 0.75, 0.75],
          [-0.75, 0.75, 0.75],
        ] as const;
        const proj = pts.map(([x, y, z]) => projectPoint(x, y, z, angleX, angleY, r, c));
        const edges = [
          [0, 1], [1, 2], [2, 3], [3, 0],
          [4, 5], [5, 6], [6, 7], [7, 4],
          [0, 4], [1, 5], [2, 6], [3, 7],
        ] as const;
        ctx.lineWidth = 1.4;
        for (const [i, j] of edges) {
          const a = proj[i]!;
          const b = proj[j]!;
          const alpha = Math.max(0.35, Math.min(0.95, (a.z + b.z + 2) * 0.25));
          ctx.strokeStyle = `rgba(198, 161, 91, ${alpha})`;
          ctx.beginPath();
          ctx.moveTo(a.sx, a.sy);
          ctx.lineTo(b.sx, b.sy);
          ctx.stroke();
        }
        // Inner emerald node
        ctx.fillStyle = "#246448";
        ctx.beginPath();
        ctx.arc(c, c, size * 0.11, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#DFBE7B";
        ctx.lineWidth = 1.1;
        ctx.stroke();
      } else if (variant === "bars") {
        // 3D orbiting rising bars on rotating disc
        const barCoords = [
          { x: -0.65, z: -0.25, h: 0.55 },
          { x: -0.15, z: 0.45, h: 0.9 },
          { x: 0.4, z: -0.45, h: 0.72 },
          { x: 0.65, z: 0.35, h: 1.05 },
        ];
        const sorted = barCoords
          .map((b, idx) => {
            const top = projectPoint(b.x, -b.h + 0.35, b.z, 0.5, angleY, r, c);
            const bot = projectPoint(b.x, 0.65, b.z, 0.5, angleY, r, c);
            return { top, bot, z: bot.z, gold: idx % 2 === 1 };
          })
          .sort((a, b) => a.z - b.z);

        for (const bar of sorted) {
          ctx.strokeStyle = bar.gold ? "#DFBE7B" : "#246448";
          ctx.lineWidth = 5;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(bar.bot.sx, bar.bot.sy);
          ctx.lineTo(bar.top.sx, bar.top.sy);
          ctx.stroke();
          ctx.fillStyle = "#FFF7E0";
          ctx.beginPath();
          ctx.arc(bar.top.sx, bar.top.sy, 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (variant === "layers") {
        // 3 stacked floating 3D isometric glass planes
        for (let layer = -1; layer <= 1; layer += 1) {
          const yOff = layer * 0.48;
          const pts = [
            projectPoint(-0.8, yOff, -0.55, 0.58, angleY * 0.7, r, c),
            projectPoint(0.8, yOff, -0.55, 0.58, angleY * 0.7, r, c),
            projectPoint(0.8, yOff, 0.55, 0.58, angleY * 0.7, r, c),
            projectPoint(-0.8, yOff, 0.55, 0.58, angleY * 0.7, r, c),
          ];
          ctx.beginPath();
          ctx.moveTo(pts[0]!.sx, pts[0]!.sy);
          for (let k = 1; k < 4; k += 1) ctx.lineTo(pts[k]!.sx, pts[k]!.sy);
          ctx.closePath();
          ctx.fillStyle =
            layer === 1
              ? "rgba(198, 161, 91, 0.36)"
              : "rgba(36, 100, 72, 0.45)";
          ctx.fill();
          ctx.strokeStyle = layer === 1 ? "#DFBE7B" : "rgba(198, 161, 91, 0.75)";
          ctx.lineWidth = 1.25;
          ctx.stroke();
        }
      } else {
        // 3D radar globe with tilted golden ring
        const ringPts = 14;
        ctx.strokeStyle = "rgba(36, 100, 72, 0.9)";
        ctx.lineWidth = 1.2;
        for (let i = 0; i < 3; i += 1) {
          const phase = (i * Math.PI) / 3;
          ctx.beginPath();
          for (let s = 0; s <= ringPts; s += 1) {
            const a = (s / ringPts) * Math.PI * 2;
            const p = projectPoint(
              Math.cos(a) * Math.cos(phase),
              Math.sin(a),
              Math.cos(a) * Math.sin(phase),
              angleX,
              angleY,
              r,
              c,
            );
            if (s === 0) ctx.moveTo(p.sx, p.sy);
            else ctx.lineTo(p.sx, p.sy);
          }
          ctx.stroke();
        }
        // Golden outer orbital ring
        ctx.strokeStyle = "#DFBE7B";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let s = 0; s <= ringPts; s += 1) {
          const a = (s / ringPts) * Math.PI * 2;
          const p = projectPoint(Math.cos(a) * 1.15, 0.12 * Math.sin(a * 2), Math.sin(a) * 1.15, 0.6, angleY, r, c);
          if (s === 0) ctx.moveTo(p.sx, p.sy);
          else ctx.lineTo(p.sx, p.sy);
        }
        ctx.stroke();

        // Orbiting bright gold satellite dot
        const sat = projectPoint(Math.cos(angleY * 2) * 1.15, 0, Math.sin(angleY * 2) * 1.15, 0.6, angleY, r, c);
        ctx.fillStyle = "#FFF7E0";
        ctx.beginPath();
        ctx.arc(sat.sx, sat.sy, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const tick = () => {
      if (visible && !reducedMotion) {
        const speed = hoveredRef.current ? 0.032 : 0.014;
        angleY += speed;
        angleX += speed * 0.35;
        draw();
      }
      frameId = window.requestAnimationFrame(tick);
    };

    draw();

    const observer =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              visible = Boolean(entries[0]?.isIntersecting);
            },
            { threshold: 0.05 },
          )
        : null;
    observer?.observe(canvas);

    if (!reducedMotion) {
      frameId = window.requestAnimationFrame(tick);
    }

    return () => {
      if (frameId) window.cancelAnimationFrame(frameId);
      observer?.disconnect();
    };
  }, [variant, size]);

  return (
    <div
      style={{ width: `${size}px`, height: `${size}px`, flexShrink: 0 }}
      onPointerEnter={() => {
        hoveredRef.current = true;
      }}
      onPointerLeave={() => {
        hoveredRef.current = false;
      }}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} style={{ width: "100%", height: "100%", display: "block" }} />
    </div>
  );
}
