import React, { useEffect, useRef, type CSSProperties } from "react";
import { cn } from "@/lib/utils";

export interface DotGridBackgroundProps {
  dotColor?: string;
  dotSize?: number;
  dotSpacing?: number;
  orbitSpeed?: number;
  impactRadius?: number;
  scaleOnHover?: number;
  enableRevolve?: boolean;
  style?: CSSProperties;
  className?: string;
  width?: CSSProperties["width"];
  height?: CSSProperties["height"];
}

interface GridDot {
  bx: number;
  by: number;
  inclination: number;
  ascension: number;
  phase: number;
  speedMult: number;
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function resolveVar(raw: string, el: HTMLElement): string {
  const s = raw.trim();
  if (!s.startsWith("var(")) return s;
  const inner = s.slice(4, -1).trim();
  const commaIdx = inner.indexOf(",");
  const varName = (commaIdx !== -1 ? inner.slice(0, commaIdx) : inner).trim();
  const fallback = commaIdx !== -1 ? inner.slice(commaIdx + 1).trim() : "";
  try {
    const resolved = getComputedStyle(el).getPropertyValue(varName).trim();
    if (resolved) return resolved;
  } catch {
    // Ignore computed style lookup failures
  }
  if (fallback) return resolveVar(fallback, el);
  return "#888888";
}

function parseColor(raw: string, el: HTMLElement): { r: number; g: number; b: number } {
  const color = resolveVar(raw, el);
  if (color.startsWith("rgb")) {
    const m = color.match(/[\d.]+/g) || [];
    return {
      r: Number(m[0]) || 0,
      g: Number(m[1]) || 0,
      b: Number(m[2]) || 0,
    };
  }
  let h = color.replace("#", "");
  if (h.length === 3) {
    h = h
      .split("")
      .map((c) => c + c)
      .join("");
  }
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return { r: 136, g: 136, b: 136 };
  return {
    r: (n >> 16) & 255,
    g: (n >> 8) & 255,
    b: n & 255,
  };
}

/**
 * Interactive canvas dot-grid background with 3D orbital cursor reaction.
 */
export const DotGridBackground: React.FC<DotGridBackgroundProps> = ({
  dotColor = "#6366f1",
  dotSize = 3,
  dotSpacing = 28,
  orbitSpeed = 1.5,
  impactRadius = 100,
  scaleOnHover = 1.8,
  enableRevolve = true,
  style,
  className,
  width = "100%",
  height = "100%",
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const cfgRef = useRef({
    dotColor,
    dotSize,
    dotSpacing,
    orbitSpeed,
    impactRadius,
    scaleOnHover,
    enableRevolve,
  });

  const dotsRef = useRef<GridDot[]>([]);
  const spacingSnapRef = useRef(dotSpacing);
  const redrawRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    cfgRef.current = {
      dotColor,
      dotSize,
      dotSpacing,
      orbitSpeed,
      impactRadius,
      scaleOnHover,
      enableRevolve,
    };
    redrawRef.current?.();
  }, [dotColor, dotSize, dotSpacing, orbitSpeed, impactRadius, scaleOnHover, enableRevolve]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let W = 0;
    let H = 0;
    let lastDpr = 0;
    const mouse = { x: -9999, y: -9999 };
    let hovering = false;
    let leaveTs = 0;
    let prevTs = 0;
    let raf = 0;
    let globalAngle = 0;
    let isRendered = true;
    let isDocumentVisible = !document.hidden;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = motionQuery.matches;

    let cachedColorRaw = "";
    let cachedRgb = parseColor(cfgRef.current.dotColor, canvas);
    cachedColorRaw = cfgRef.current.dotColor;

    function getDotRgb() {
      const raw = cfgRef.current.dotColor;
      if (raw !== cachedColorRaw || raw.trim().startsWith("var(")) {
        cachedRgb = parseColor(raw, canvas!);
        cachedColorRaw = raw;
      }
      return cachedRgb;
    }

    function buildDots() {
      const sp = cfgRef.current.dotSpacing;
      spacingSnapRef.current = sp;
      dotsRef.current = [];
      const cols = Math.ceil(W / sp) + 2;
      const rows = Math.ceil(H / sp) + 2;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          dotsRef.current.push({
            bx: c * sp,
            by: r * sp,
            inclination: Math.random() * Math.PI,
            ascension: Math.random() * Math.PI * 2,
            phase: Math.random() * Math.PI * 2,
            speedMult: 0.7 + Math.random() * 0.6,
          });
        }
      }
    }

    function drawFrame(ts: number) {
      if (!ctx || W <= 0 || H <= 0) return;

      const cfg = cfgRef.current;
      if (spacingSnapRef.current !== cfg.dotSpacing) buildDots();

      const dt = prevTs ? Math.min((ts - prevTs) / 1e3, 0.05) : 0;
      prevTs = ts;

      if (!reducedMotion) {
        globalAngle += cfg.orbitSpeed * dt;
      }

      ctx.clearRect(0, 0, W, H);

      const rgb = getDotRgb();
      const mx = mouse.x;
      const my = mouse.y;
      const timeSinceLeave = hovering ? 0 : Math.max(0, ts - leaveTs) / 1e3;
      const decay = hovering ? 1 : smoothstep(Math.max(0, 1 - timeSinceLeave * 1.5));

      const restFill = `rgba(${rgb.r},${rgb.g},${rgb.b},0.3)`;
      const baseRadius = cfg.dotSize / 2;

      for (const d of dotsRef.current) {
        let x = d.bx;
        let y = d.by;
        let scale = 1;
        let alpha = 0.3;
        let active = false;

        if (!reducedMotion && decay > 0 && mx > -9000) {
          const dx = d.bx - mx;
          const dy = d.by - my;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < cfg.impactRadius) {
            active = true;
            const t = dist / cfg.impactRadius;
            const inf = smoothstep(1 - t) * decay;

            if (cfg.enableRevolve) {
              const orbitR = (1 - t) * cfg.dotSpacing * 0.7 * inf;
              const theta = globalAngle * d.speedMult + d.phase;
              const cosA = Math.cos(d.ascension);
              const sinA = Math.sin(d.ascension);
              const cosI = Math.cos(d.inclination);
              const sinI = Math.sin(d.inclination);
              const lx = Math.cos(theta);
              const ly = Math.sin(theta) * cosI;
              const lz = Math.sin(theta) * sinI;
              const ox = (lx * cosA - ly * sinA) * orbitR;
              const oy = (lx * sinA + ly * cosA) * orbitR;
              x = d.bx + ox;
              y = d.by + oy;
              const depthScale = 0.75 + 0.25 * ((lz + 1) * 0.5);
              scale = (1 + (cfg.scaleOnHover - 1) * inf) * depthScale;
              alpha = (0.3 + 0.7 * inf) * depthScale;
            } else {
              scale = 1 + (cfg.scaleOnHover - 1) * inf;
              alpha = 0.3 + 0.7 * inf;
            }
          }
        }

        const r = baseRadius * scale;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = active ? `rgba(${rgb.r},${rgb.g},${rgb.b},${alpha})` : restFill;
        ctx.fill();
      }

      if (!hovering && decay === 0) {
        mouse.x = -9999;
        mouse.y = -9999;
      }
    }

    function stopLoop() {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      prevTs = 0;
    }

    function needsContinuousLoop(now: number): boolean {
      if (reducedMotion || !isRendered || !isDocumentVisible) return false;
      if (hovering && cfgRef.current.enableRevolve) return true;
      if (!hovering && mouse.x > -9000) {
        const timeSinceLeave = Math.max(0, now - leaveTs) / 1e3;
        return timeSinceLeave * 1.5 < 1;
      }
      return false;
    }

    function loop(ts: number) {
      raf = 0;
      if (!isRendered || !isDocumentVisible || reducedMotion) {
        prevTs = 0;
        return;
      }
      drawFrame(ts);
      if (needsContinuousLoop(ts)) {
        raf = requestAnimationFrame(loop);
      } else {
        prevTs = 0;
      }
    }

    function scheduleTick() {
      if (!isRendered || !isDocumentVisible) return;
      if (!raf) {
        raf = requestAnimationFrame(loop);
      }
    }

    function resize() {
      if (!canvas || !ctx) return;
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      if (
        Math.abs(rect.width - W) < 0.5 &&
        Math.abs(rect.height - H) < 0.5 &&
        dpr === lastDpr &&
        dotsRef.current.length > 0
      ) {
        return;
      }
      W = rect.width;
      H = rect.height;
      lastDpr = dpr;
      canvas.width = Math.max(1, Math.round(W * dpr));
      canvas.height = Math.max(1, Math.round(H * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildDots();
      drawFrame(performance.now());
    }

    redrawRef.current = () => {
      if (!isRendered || !isDocumentVisible) return;
      if (needsContinuousLoop(performance.now())) {
        scheduleTick();
      } else {
        drawFrame(performance.now());
      }
    };

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    const updatePointer = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      mouse.x = clientX - rect.left;
      mouse.y = clientY - rect.top;
      hovering = true;
      scheduleTick();
    };

    const startLeaveDecay = () => {
      if (!hovering) return;
      hovering = false;
      leaveTs = performance.now();
      scheduleTick();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      updatePointer(e.clientX, e.clientY);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        updatePointer(e.clientX, e.clientY);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        startLeaveDecay();
      }
    };

    const onDocumentLeave = () => {
      startLeaveDecay();
    };

    const onWindowBlur = () => {
      startLeaveDecay();
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    window.addEventListener("pointercancel", onPointerUp, { passive: true });
    document.documentElement.addEventListener("mouseleave", onDocumentLeave);
    window.addEventListener("blur", onWindowBlur);

    // Pause animation when browser skips rendering via content-visibility: auto,
    // with IntersectionObserver fallback for older browsers.
    const supportsContentVisibility = "contentVisibility" in document.documentElement.style;

    const onContentVisibilityChange = (event: Event) => {
      const skipped = (event as Event & { skipped?: boolean }).skipped;
      isRendered = !skipped;
      if (isRendered) {
        redrawRef.current?.();
      } else {
        stopLoop();
      }
    };

    let intersectionObserver: IntersectionObserver | null = null;
    if (supportsContentVisibility) {
      container.addEventListener("contentvisibilityautostatechange", onContentVisibilityChange);
    } else if (typeof IntersectionObserver !== "undefined") {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            isRendered = entry.isIntersecting;
            if (isRendered) {
              redrawRef.current?.();
            } else {
              stopLoop();
            }
          }
        },
        { rootMargin: "200px" }
      );
      intersectionObserver.observe(container);
    }

    const onVisibilityChange = () => {
      isDocumentVisible = !document.hidden;
      if (isDocumentVisible) {
        prevTs = 0;
        redrawRef.current?.();
      } else {
        stopLoop();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const onMotionChange = (event: MediaQueryListEvent) => {
      reducedMotion = event.matches;
      if (reducedMotion) {
        stopLoop();
        drawFrame(performance.now());
      } else {
        redrawRef.current?.();
      }
    };
    motionQuery.addEventListener("change", onMotionChange);

    const themeObserver = new MutationObserver(() => {
      cachedColorRaw = "";
      if (!raf) {
        drawFrame(performance.now());
      }
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "style"],
    });

    return () => {
      redrawRef.current = null;
      stopLoop();
      ro.disconnect();
      intersectionObserver?.disconnect();
      themeObserver.disconnect();
      container.removeEventListener("contentvisibilityautostatechange", onContentVisibilityChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      motionQuery.removeEventListener("change", onMotionChange);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      document.documentElement.removeEventListener("mouseleave", onDocumentLeave);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={cn("pointer-events-none select-none overflow-hidden", className)}
      style={{
        width,
        height,
        contentVisibility: "auto",
        containIntrinsicSize: "auto none auto 500px",
        ...style,
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          display: "block",
          width: "100%",
          height: "100%",
        }}
      />
    </div>
  );
};

export default DotGridBackground;
