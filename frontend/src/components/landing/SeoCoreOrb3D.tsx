"use client";

import { useEffect, useRef } from "react";

interface LatticeNode {
  x: number;
  y: number;
  z: number;
  isGold: boolean;
  size: number;
}

function buildFibonacciSphere(count: number): LatticeNode[] {
  const nodes: LatticeNode[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i += 1) {
    const y = 1 - (i / (count - 1)) * 2;
    const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    nodes.push({
      x: Math.cos(theta) * radiusAtY,
      y,
      z: Math.sin(theta) * radiusAtY,
      isGold: i % 3 === 0,
      size: i % 3 === 0 ? 3.8 : 2.1,
    });
  }
  return nodes;
}

/**
 * Lightweight, GPU-friendly 3D projected SEO neural constellation canvas.
 * Pauses animation off-screen and collapses cleanly to a static high-DPI frame
 * under prefers-reduced-motion: reduce.
 */
export function SeoCoreOrb3D({ size = 340 }: { size?: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerTiltRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

    const nodes = buildFibonacciSphere(42);
    let angleY = 0.5;
    let angleX = 0.34;
    let frameId = 0;
    let isVisible = true;

    const setupDpr = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = size * dpr;
      canvas.height = size * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    setupDpr();

    const project = (n: LatticeNode, ax: number, ay: number) => {
      const cosY = Math.cos(ay);
      const sinY = Math.sin(ay);
      const cosX = Math.cos(ax);
      const sinX = Math.sin(ax);

      const x1 = n.x * cosY - n.z * sinY;
      const z1 = n.x * sinY + n.z * cosY;
      const y2 = n.y * cosX - z1 * sinX;
      const z2 = n.y * sinX + z1 * cosX;

      const scale = 2.6 / (3.8 - z2);
      const r = size * 0.31;
      return {
        sx: size / 2 + x1 * r * scale,
        sy: size / 2 + y2 * r * scale,
        z: z2,
        scale,
        isGold: n.isGold,
        size: n.size,
      };
    };

    const drawFrame = () => {
      ctx.clearRect(0, 0, size, size);
      const cx = size / 2;
      const cy = size / 2;

      // Ambient emerald & gold radial core glow
      const coreGrad = ctx.createRadialGradient(cx, cy, 8, cx, cy, size * 0.48);
      coreGrad.addColorStop(0, "rgba(198, 161, 91, 0.28)");
      coreGrad.addColorStop(0.35, "rgba(36, 100, 72, 0.34)");
      coreGrad.addColorStop(0.7, "rgba(18, 59, 43, 0.16)");
      coreGrad.addColorStop(1, "rgba(13, 25, 18, 0)");
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.48, 0, Math.PI * 2);
      ctx.fill();

      // Subtle layered brushed-gold metallic pedestal discs below globe
      ctx.save();
      ctx.translate(cx, cy + size * 0.34);
      ctx.strokeStyle = "rgba(223, 190, 123, 0.55)";
      ctx.lineWidth = 2;
      ctx.fillStyle = "rgba(198, 161, 91, 0.14)";
      ctx.beginPath();
      ctx.ellipse(0, 6, size * 0.28, size * 0.065, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = "rgba(198, 161, 91, 0.75)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(0, 0, size * 0.21, size * 0.048, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Subtle tilted orbital rings around globe
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.35 + pointerTiltRef.current.x * 0.08);
      ctx.strokeStyle = "rgba(198, 161, 91, 0.58)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(0, 0, size * 0.43, size * 0.145, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.rotate(1.05);
      ctx.strokeStyle = "rgba(223, 190, 123, 0.42)";
      ctx.beginPath();
      ctx.ellipse(0, 0, size * 0.39, size * 0.125, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      const projected = nodes.map((n) =>
        project(
          n,
          angleX + pointerTiltRef.current.y * 0.25,
          angleY + pointerTiltRef.current.x * 0.25,
        ),
      );

      // Connect nearby 3D mesh edges
      for (let i = 0; i < projected.length; i += 1) {
        const a = projected[i]!;
        for (let j = i + 1; j < projected.length; j += 1) {
          const b = projected[j]!;
          const dx = a.sx - b.sx;
          const dy = a.sy - b.sy;
          const distSq = dx * dx + dy * dy;
          if (distSq < size * size * 0.038) {
            const depthAlpha = Math.max(0.06, Math.min(0.42, (a.z + b.z + 2) * 0.1));
            ctx.strokeStyle =
              a.isGold || b.isGold
                ? `rgba(198, 161, 91, ${depthAlpha * 1.15})`
                : `rgba(110, 231, 183, ${depthAlpha * 0.65})`;
            ctx.lineWidth = a.isGold && b.isGold ? 1.1 : 0.75;
            ctx.beginPath();
            ctx.moveTo(a.sx, a.sy);
            ctx.lineTo(b.sx, b.sy);
            ctx.stroke();
          }
        }
      }

      // Painter-sort nodes by z depth
      projected.sort((a, b) => a.z - b.z);
      for (const p of projected) {
        const alpha = Math.max(0.28, Math.min(1, (p.z + 1.4) / 2.2));
        if (p.isGold) {
          ctx.fillStyle = `rgba(198, 161, 91, ${alpha})`;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, p.size * p.scale, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = `rgba(243, 246, 242, ${alpha * 0.88})`;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, p.size * p.scale * 0.85, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    const tick = () => {
      if (isVisible && !reducedMotion) {
        angleY += 0.0055;
        angleX += 0.0018;
        drawFrame();
      }
      frameId = window.requestAnimationFrame(tick);
    };

    drawFrame();

    const observer =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              isVisible = Boolean(entries[0]?.isIntersecting);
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
        const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
        const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
        pointerTiltRef.current = { x: nx, y: ny };
      }}
      onPointerLeave={() => {
        pointerTiltRef.current = { x: 0, y: 0 };
      }}
      aria-hidden="true"
    >
      <canvas
        ref={canvasRef}
        style={{ width: "100%", height: "100%", display: "block" }}
      />
    </div>
  );
}
