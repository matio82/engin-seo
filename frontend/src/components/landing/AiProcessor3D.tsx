"use client";

import { useEffect, useRef } from "react";

function isoProject(
  x: number,
  y: number,
  z: number,
  rotY: number,
  scale: number,
  cx: number,
  cy: number,
) {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const rx = x * cos - z * sin;
  const rz = x * sin + z * cos;
  const tilt = 0.58;
  const sx = cx + rx * scale;
  const sy = cy + (y * Math.cos(tilt) + rz * Math.sin(tilt)) * scale * 0.92;
  return { sx, sy, depth: rz };
}

/**
 * Interactive 3D Isometric AI Processor Engine Canvas:
 * Renders a floating translucent Emerald Glass cube above a glowing Brushed-Gold
 * circuit board with animated energy pulses and rising 3D telemetry bars.
 */
export function AiProcessor3D({ size = 340 }: { size?: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoverOffsetRef = useRef(0);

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

    let t = 0;
    let visible = true;
    let frameId = 0;

    const draw = () => {
      ctx.clearRect(0, 0, size, size);
      const cx = size / 2;
      const cy = size * 0.56;
      const scale = size * 0.25;
      const rotY = Math.PI / 4 + Math.sin(t * 0.4) * 0.14 + hoverOffsetRef.current * 0.22;
      const floatY = Math.sin(t * 1.4) * 0.08;

      // Deep volumetric emerald & gold glow
      const glow = ctx.createRadialGradient(cx, cy - 10, 8, cx, cy, size * 0.48);
      glow.addColorStop(0, "rgba(198, 161, 91, 0.34)");
      glow.addColorStop(0.45, "rgba(36, 100, 72, 0.38)");
      glow.addColorStop(1, "rgba(13, 25, 18, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy - 8, size * 0.48, 0, Math.PI * 2);
      ctx.fill();

      // 1. Isometric Dark Circuit Platform
      const baseCorners = [
        isoProject(-1.45, 0.65, -1.45, rotY, scale, cx, cy),
        isoProject(1.45, 0.65, -1.45, rotY, scale, cx, cy),
        isoProject(1.45, 0.65, 1.45, rotY, scale, cx, cy),
        isoProject(-1.45, 0.65, 1.45, rotY, scale, cx, cy),
      ];
      ctx.beginPath();
      ctx.moveTo(baseCorners[0]!.sx, baseCorners[0]!.sy);
      for (let i = 1; i < 4; i += 1) ctx.lineTo(baseCorners[i]!.sx, baseCorners[i]!.sy);
      ctx.closePath();
      ctx.fillStyle = "rgba(18, 59, 43, 0.72)";
      ctx.fill();
      ctx.strokeStyle = "rgba(198, 161, 91, 0.55)";
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // 2. Circuit Traces with Traveling Gold Light Pulses
      const traceDirs = [
        [-1, 0], [1, 0], [0, -1], [0, 1],
        [-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7],
      ] as const;

      traceDirs.forEach(([dx, dz], idx) => {
        const pStart = isoProject(dx * 0.45, 0.62, dz * 0.45, rotY, scale, cx, cy);
        const pMid = isoProject(dx * 0.95, 0.62, dz * 0.95, rotY, scale, cx, cy);
        const pEnd = isoProject(dx * 1.32, 0.62, dz * 1.32, rotY, scale, cx, cy);

        ctx.strokeStyle = "rgba(198, 161, 91, 0.42)";
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(pStart.sx, pStart.sy);
        ctx.lineTo(pMid.sx, pMid.sy);
        ctx.lineTo(pEnd.sx, pEnd.sy);
        ctx.stroke();

        // Pulse dot traveling along trace
        const pulse = (t * 0.65 + idx * 0.17) % 1;
        const px = pEnd.sx + (pStart.sx - pEnd.sx) * pulse;
        const py = pEnd.sy + (pStart.sy - pEnd.sy) * pulse;
        ctx.fillStyle = "#DFBE7B";
        ctx.beginPath();
        ctx.arc(px, py, 2.3, 0, Math.PI * 2);
        ctx.fill();
      });

      // 3. Rising 3D Golden Data Pillars behind Cube
      const pillars = [
        { x: -0.95, z: -0.85, baseH: 0.48 },
        { x: -0.45, z: -1.05, baseH: 0.85 },
        { x: 0.45, z: -1.05, baseH: 0.68 },
        { x: 0.95, z: -0.85, baseH: 1.02 },
      ];
      pillars.forEach((p, idx) => {
        const animH = p.baseH + Math.sin(t * 1.9 + idx) * 0.14;
        const bot = isoProject(p.x, 0.58, p.z, rotY, scale, cx, cy);
        const top = isoProject(p.x, 0.58 - animH, p.z, rotY, scale, cx, cy);
        ctx.strokeStyle = "rgba(198, 161, 91, 0.88)";
        ctx.lineWidth = 7;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(bot.sx, bot.sy);
        ctx.lineTo(top.sx, top.sy);
        ctx.stroke();
        ctx.fillStyle = "#FFF5D6";
        ctx.beginPath();
        ctx.arc(top.sx, top.sy, 2.6, 0, Math.PI * 2);
        ctx.fill();
      });

      // 4. Floating Emerald Glass AI Cube (Top + Left + Right faces)
      const topY = -0.78 + floatY;
      const botY = 0.06 + floatY;
      const s = 0.58;
      const vTop = [
        isoProject(-s, topY, -s, rotY, scale, cx, cy),
        isoProject(s, topY, -s, rotY, scale, cx, cy),
        isoProject(s, topY, s, rotY, scale, cx, cy),
        isoProject(-s, topY, s, rotY, scale, cx, cy),
      ];
      const vBot = [
        isoProject(-s, botY, -s, rotY, scale, cx, cy),
        isoProject(s, botY, -s, rotY, scale, cx, cy),
        isoProject(s, botY, s, rotY, scale, cx, cy),
        isoProject(-s, botY, s, rotY, scale, cx, cy),
      ];

      // Bottom glow under levitating cube
      const shadowCenter = isoProject(0, 0.56, 0, rotY, scale, cx, cy);
      ctx.fillStyle = "rgba(198, 161, 91, 0.25)";
      ctx.beginPath();
      ctx.ellipse(shadowCenter.sx, shadowCenter.sy, scale * 0.65, scale * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();

      // Side face A
      ctx.beginPath();
      ctx.moveTo(vTop[3]!.sx, vTop[3]!.sy);
      ctx.lineTo(vTop[2]!.sx, vTop[2]!.sy);
      ctx.lineTo(vBot[2]!.sx, vBot[2]!.sy);
      ctx.lineTo(vBot[3]!.sx, vBot[3]!.sy);
      ctx.closePath();
      ctx.fillStyle = "rgba(18, 59, 43, 0.88)";
      ctx.fill();
      ctx.strokeStyle = "rgba(198, 161, 91, 0.85)";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Side face B
      ctx.beginPath();
      ctx.moveTo(vTop[2]!.sx, vTop[2]!.sy);
      ctx.lineTo(vTop[1]!.sx, vTop[1]!.sy);
      ctx.lineTo(vBot[1]!.sx, vBot[1]!.sy);
      ctx.lineTo(vBot[2]!.sx, vBot[2]!.sy);
      ctx.closePath();
      ctx.fillStyle = "rgba(36, 100, 72, 0.78)";
      ctx.fill();
      ctx.strokeStyle = "rgba(223, 190, 123, 0.9)";
      ctx.stroke();

      // Top glass cap
      ctx.beginPath();
      ctx.moveTo(vTop[0]!.sx, vTop[0]!.sy);
      ctx.lineTo(vTop[1]!.sx, vTop[1]!.sy);
      ctx.lineTo(vTop[2]!.sx, vTop[2]!.sy);
      ctx.lineTo(vTop[3]!.sx, vTop[3]!.sy);
      ctx.closePath();
      const capGrad = ctx.createLinearGradient(vTop[0]!.sx, vTop[0]!.sy, vTop[2]!.sx, vTop[2]!.sy);
      capGrad.addColorStop(0, "rgba(36, 100, 72, 0.92)");
      capGrad.addColorStop(1, "rgba(198, 161, 91, 0.34)");
      ctx.fillStyle = capGrad;
      ctx.fill();
      ctx.strokeStyle = "#DFBE7B";
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Glowing AI emblem on top cube cap
      const coreCenter = isoProject(0, topY, 0, rotY, scale, cx, cy);
      ctx.fillStyle = "#DFBE7B";
      ctx.font = "700 15px var(--font-latin), sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("AI", coreCenter.sx, coreCenter.sy);
    };

    const tick = () => {
      if (visible && !reducedMotion) {
        t += 0.025;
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
  }, [size]);

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        maxWidth: `${size}px`,
        aspectRatio: "1 / 1",
        margin: "0 auto",
      }}
      onPointerMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        hoverOffsetRef.current = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      }}
      onPointerLeave={() => {
        hoverOffsetRef.current = 0;
      }}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} style={{ width: "100%", height: "100%", display: "block" }} />
    </div>
  );
}
