"use client";

import { useEffect, useRef } from "react";

export type StaffBackgroundVariant = "hero" | "subtle" | "spotlight";
export type StaffBackgroundMode = "fill" | "sticky";

export interface InteractiveStaffBackgroundProps {
  variant?: StaffBackgroundVariant;
  mode?: StaffBackgroundMode;
  className?: string;
}

interface VariantPreset {
  inkRgb: string;
  restAlpha: number;
  maxActiveAlpha: number;
  interactionRadius: number;
  maxDisplacement: number;
  pullFactor: number;
  velocityFactor: number;
  spotlightRadius?: number;
}

const PRESETS: Record<StaffBackgroundVariant, VariantPreset> = {
  hero: {
    inkRgb: "20, 27, 52",
    restAlpha: 0.24,
    maxActiveAlpha: 0.65,
    interactionRadius: 50,
    maxDisplacement: 16,
    pullFactor: 0.24,
    velocityFactor: 0.3,
  },
  subtle: {
    inkRgb: "20, 27, 52",
    restAlpha: 0.085,
    maxActiveAlpha: 0.22,
    interactionRadius: 46,
    maxDisplacement: 10,
    pullFactor: 0.16,
    velocityFactor: 0.18,
  },
  spotlight: {
    inkRgb: "20, 27, 52",
    restAlpha: 0.2,
    maxActiveAlpha: 0.48,
    interactionRadius: 48,
    maxDisplacement: 12,
    pullFactor: 0.2,
    velocityFactor: 0.24,
    spotlightRadius: 175,
  },
};

type NoteKind = "quarter" | "half" | "eighth" | "sixteenth";

interface NoteSpec {
  x: number;
  step: number;
  type: NoteKind;
  beamGroup?: string;
}

interface ComputedNote extends NoteSpec {
  y: number;
  stemUp: boolean;
  stemX: number;
  stemTipY: number;
}

interface SpringSegment {
  x0: number;
  x1: number;
  count: number;
  xs: Float32Array;
  ys: Float32Array;
  vs: Float32Array;
  as: Float32Array;
  sleeping: boolean;
  energy: number;
}

interface StaffLine {
  baseY: number;
  segments: SpringSegment[];
}

interface Staff {
  index: number;
  topY: number;
  bottomY: number;
  leftX: number;
  rightX: number;
  barXs: number[];
  clefX: number;
  lines: StaffLine[];
  notes: NoteSpec[];
  maxEnergy: number;
}

const SPRING_K = 230;
const TENSION_K = 440;
const DAMPING = 4.8;
const NODE_SPACING = 6;

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateMeasureNotes(
  rng: () => number,
  x0: number,
  x1: number,
  startStep: number,
  measureId: string,
): { notes: NoteSpec[]; endStep: number } {
  const padLeft = 10;
  const padRight = 10;
  const span = Math.max(24, x1 - x0 - padLeft - padRight);
  const notes: NoteSpec[] = [];

  const r = rng();
  let step = startStep;

  const nextStep = (maxJump: number) => {
    const delta = Math.round((rng() * 2 - 1) * maxJump);
    step = Math.max(-2, Math.min(10, step + delta));
    return step;
  };

  if (r < 0.28) {
    const group = `${measureId}-a`;
    for (const p of [0.08, 0.24, 0.4, 0.56]) {
      notes.push({
        x: x0 + padLeft + p * span,
        step: nextStep(2),
        type: "eighth",
        beamGroup: group,
      });
    }
    notes.push({
      x: x0 + padLeft + 0.8 * span,
      step: nextStep(3),
      type: "quarter",
    });
  } else if (r < 0.52) {
    notes.push({
      x: x0 + padLeft + 0.1 * span,
      step: nextStep(3),
      type: "quarter",
    });
    const g16 = `${measureId}-16`;
    notes.push({
      x: x0 + padLeft + 0.34 * span,
      step: nextStep(2),
      type: "sixteenth",
      beamGroup: g16,
    });
    notes.push({
      x: x0 + padLeft + 0.45 * span,
      step: nextStep(1),
      type: "sixteenth",
      beamGroup: g16,
    });
    const g8 = `${measureId}-8`;
    notes.push({
      x: x0 + padLeft + 0.64 * span,
      step: nextStep(2),
      type: "eighth",
      beamGroup: g8,
    });
    notes.push({
      x: x0 + padLeft + 0.82 * span,
      step: nextStep(2),
      type: "eighth",
      beamGroup: g8,
    });
  } else if (r < 0.74) {
    notes.push({
      x: x0 + padLeft + 0.14 * span,
      step: nextStep(3),
      type: "half",
    });
    const g8 = `${measureId}-c`;
    notes.push({
      x: x0 + padLeft + 0.52 * span,
      step: nextStep(2),
      type: "eighth",
      beamGroup: g8,
    });
    notes.push({
      x: x0 + padLeft + 0.68 * span,
      step: nextStep(2),
      type: "eighth",
      beamGroup: g8,
    });
    notes.push({
      x: x0 + padLeft + 0.86 * span,
      step: nextStep(2),
      type: "quarter",
    });
  } else {
    const g1 = `${measureId}-d1`;
    const g2 = `${measureId}-d2`;
    for (const p of [0.08, 0.22, 0.36]) {
      notes.push({
        x: x0 + padLeft + p * span,
        step: nextStep(2),
        type: "eighth",
        beamGroup: g1,
      });
    }
    for (const p of [0.58, 0.72, 0.86]) {
      notes.push({
        x: x0 + padLeft + p * span,
        step: nextStep(2),
        type: "eighth",
        beamGroup: g2,
      });
    }
  }

  return { notes, endStep: step };
}

export default function InteractiveStaffBackground({
  variant = "hero",
  mode = "fill",
  className = "",
}: InteractiveStaffBackgroundProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;

    const ctx = context;
    const preset = PRESETS[variant];
    const reducedMotionQuery = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );
    let reducedMotion = reducedMotionQuery.matches;

    let width = 0;
    let height = 0;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let lineSpacing = 5.5;
    let staffPitch = 64;
    let measuresPerStaff = 8;
    let staves: Staff[] = [];

    const pointer = {
      x: -9999,
      y: -9999,
      prevX: -9999,
      prevY: -9999,
      vx: 0,
      vy: 0,
      active: false,
    };

    let pointerDirty = false;
    let rafId: number | null = null;
    let lastTime = performance.now();

    const isSpotlight = typeof preset.spotlightRadius === "number";
    let spotlightAlpha = 0;
    let spotX = -9999;
    let spotY = -9999;

    function buildStaves() {
      if (!canvas || width <= 0 || height <= 0) return;

      const isMobile = width < 640;
      const isTablet = width >= 640 && width < 1024;

      lineSpacing = isMobile ? 5 : 5.5;
      const staffHeight = lineSpacing * 4;
      staffPitch = isMobile ? 56 : 64;
      measuresPerStaff = isMobile ? 4 : isTablet ? 6 : 8;

      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const marginX = isMobile ? 16 : 36;
      const leftX = marginX;
      const rightX = width - marginX;
      const usableWidth = Math.max(120, rightX - leftX);

      const barXs: number[] = [];
      for (let m = 0; m <= measuresPerStaff; m++) {
        let t = m / measuresPerStaff;
        if (m > 0 && m < measuresPerStaff) {
          t += 0.018;
        }
        barXs.push(Math.round(leftX + t * usableWidth) + 0.5);
      }

      const topStart = 28;
      const staffCount = Math.ceil((height - topStart + staffPitch) / staffPitch);

      staves = [];
      const rng = createRng(202604);

      for (let s = 0; s < staffCount; s++) {
        const topY = Math.round(topStart + s * staffPitch) + 0.5;
        const lines: StaffLine[] = [];

        for (let l = 0; l < 5; l++) {
          const baseY = topY + l * lineSpacing;
          const segments: SpringSegment[] = [];

          for (let m = 0; m < measuresPerStaff; m++) {
            const x0 = barXs[m];
            const x1 = barXs[m + 1];
            const segLen = x1 - x0;
            const numNodes = Math.max(6, Math.round(segLen / NODE_SPACING));
            const count = numNodes + 1;

            const xs = new Float32Array(count);
            const ys = new Float32Array(count);
            const vs = new Float32Array(count);
            const as = new Float32Array(count);

            for (let i = 0; i < count; i++) {
              xs[i] = x0 + (i / numNodes) * segLen;
            }

            segments.push({
              x0,
              x1,
              count,
              xs,
              ys,
              vs,
              as,
              sleeping: true,
              energy: 0,
            });
          }

          lines.push({ baseY, segments });
        }

        const clefX = leftX + 12;
        const notes: NoteSpec[] = [];
        let currentStep = Math.floor(rng() * 6) + 1;

        for (let m = 0; m < measuresPerStaff; m++) {
          const mx0 = m === 0 ? clefX + 12 : barXs[m];
          const mx1 = barXs[m + 1];
          const generated = generateMeasureNotes(
            rng,
            mx0,
            mx1,
            currentStep,
            `s${s}m${m}`,
          );
          currentStep = generated.endStep;
          for (let k = 0; k < generated.notes.length; k++) {
            notes.push(generated.notes[k]);
          }
        }

        staves.push({
          index: s,
          topY,
          bottomY: topY + staffHeight,
          leftX,
          rightX,
          barXs,
          clefX,
          lines,
          notes,
          maxEnergy: 0,
        });
      }
    }

    function getLineDisplacement(
      staff: Staff,
      lineIndex: number,
      x: number,
    ): number {
      const clampedLine = Math.max(0, Math.min(4, lineIndex));
      const segments = staff.lines[clampedLine].segments;

      for (let m = 0; m < segments.length; m++) {
        const seg = segments[m];
        if (x >= seg.x0 && x <= seg.x1) {
          if (seg.sleeping) return 0;
          const t = (x - seg.x0) / (seg.x1 - seg.x0);
          const fIdx = t * (seg.count - 1);
          const i0 = Math.floor(fIdx);
          const i1 = Math.min(seg.count - 1, i0 + 1);
          const frac = fIdx - i0;
          return seg.ys[i0] * (1 - frac) + seg.ys[i1] * frac;
        }
      }
      return 0;
    }

    function getPitchY(staff: Staff, step: number, x: number): number {
      const baseY = staff.bottomY - step * (lineSpacing * 0.5);

      let disp = 0;
      if (step <= 0) {
        disp = getLineDisplacement(staff, 4, x);
      } else if (step >= 8) {
        disp = getLineDisplacement(staff, 0, x);
      } else if (step % 2 === 0) {
        disp = getLineDisplacement(staff, 4 - step / 2, x);
      } else {
        const lowerLineIdx = 4 - Math.floor(step / 2);
        disp =
          0.5 *
          (getLineDisplacement(staff, lowerLineIdx, x) +
            getLineDisplacement(staff, lowerLineIdx - 1, x));
      }

      return baseY + disp;
    }

    function stepPhysics(dt: number): boolean {
      const substeps = 3;
      const h = Math.min(dt, 0.033) / substeps;
      const radius = preset.interactionRadius;
      const maxDispLimit = preset.maxDisplacement;
      let anyAwake = false;

      for (let s = 0; s < staves.length; s++) {
        const staff = staves[s];
        let staffMaxEnergy = 0;

        const pointerNearStaff =
          pointer.active &&
          pointer.y >= staff.topY - radius - 20 &&
          pointer.y <= staff.bottomY + radius + 20;

        for (let l = 0; l < 5; l++) {
          const line = staff.lines[l];
          const baseY = line.baseY;
          const dyToRest = pointer.y - baseY;
          const pointerNearLine =
            pointerNearStaff && Math.abs(dyToRest) <= radius + maxDispLimit;

          for (let m = 0; m < line.segments.length; m++) {
            const seg = line.segments[m];
            const count = seg.count;
            const xs = seg.xs;
            const ys = seg.ys;
            const vs = seg.vs;
            const as = seg.as;

            if (
              pointerNearLine &&
              pointer.x >= seg.x0 - radius &&
              pointer.x <= seg.x1 + radius
            ) {
              for (let i = 1; i < count - 1; i++) {
                const dx = xs[i] - pointer.x;
                if (Math.abs(dx) < radius) {
                  const dy = pointer.y - (baseY + ys[i]);
                  const dist = Math.hypot(dx, dy);

                  if (dist < radius) {
                    seg.sleeping = false;
                    const w = 0.5 * (1 + Math.cos((Math.PI * dist) / radius));
                    const pullTarget = Math.max(
                      -maxDispLimit,
                      Math.min(maxDispLimit, dyToRest * 0.5),
                    );
                    ys[i] += (pullTarget - ys[i]) * w * preset.pullFactor;
                    vs[i] += pointer.vy * w * preset.velocityFactor;
                  }
                }
              }
            }

            if (seg.sleeping) {
              seg.energy = 0;
              continue;
            }

            let maxDisp = 0;
            let maxVel = 0;

            for (let step = 0; step < substeps; step++) {
              for (let i = 1; i < count - 1; i++) {
                const currY = ys[i];
                as[i] =
                  -SPRING_K * currY +
                  TENSION_K * (ys[i - 1] + ys[i + 1] - 2 * currY) -
                  DAMPING * vs[i];
              }

              for (let i = 1; i < count - 1; i++) {
                let v = vs[i] + as[i] * h;
                let y = ys[i] + v * h;

                if (y > maxDispLimit) {
                  y = maxDispLimit;
                  v *= 0.5;
                } else if (y < -maxDispLimit) {
                  y = -maxDispLimit;
                  v *= 0.5;
                }

                ys[i] = y;
                vs[i] = v;

                if (step === substeps - 1) {
                  const ay = Math.abs(y);
                  const av = Math.abs(v);
                  if (ay > maxDisp) maxDisp = ay;
                  if (av > maxVel) maxVel = av;
                }
              }

              ys[0] = 0;
              vs[0] = 0;
              ys[count - 1] = 0;
              vs[count - 1] = 0;
            }

            if (maxDisp < 0.02 && maxVel < 0.08) {
              ys.fill(0);
              vs.fill(0);
              seg.sleeping = true;
              seg.energy = 0;
            } else {
              anyAwake = true;
              seg.energy = Math.min(1, maxDisp / 9 + maxVel / 180);
              if (seg.energy > staffMaxEnergy) staffMaxEnergy = seg.energy;
            }
          }
        }

        staff.maxEnergy = staffMaxEnergy;
      }

      pointer.vx *= 0.65;
      pointer.vy *= 0.65;

      return anyAwake;
    }

    function drawTrebleClef(staff: Staff, alpha: number) {
      const gLineDisp = getLineDisplacement(staff, 3, staff.clefX);
      const cx = staff.clefX;
      const gY = staff.lines[3].baseY + gLineDisp;
      const u = lineSpacing;

      ctx.save();
      ctx.translate(cx, gY);
      ctx.strokeStyle = `rgba(${preset.inkRgb}, ${alpha})`;
      ctx.fillStyle = `rgba(${preset.inkRgb}, ${alpha})`;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = 1;

      ctx.beginPath();
      ctx.moveTo(0.15 * u, -0.1 * u);
      ctx.bezierCurveTo(
        0.75 * u,
        -0.45 * u,
        0.95 * u,
        0.55 * u,
        0.1 * u,
        0.85 * u,
      );
      ctx.bezierCurveTo(
        -0.85 * u,
        1.0 * u,
        -1.1 * u,
        -0.15 * u,
        -0.25 * u,
        -1.05 * u,
      );
      ctx.bezierCurveTo(
        0.55 * u,
        -1.9 * u,
        0.72 * u,
        -3.2 * u,
        0.18 * u,
        -3.75 * u,
      );
      ctx.bezierCurveTo(
        -0.28 * u,
        -4.15 * u,
        -0.58 * u,
        -3.45 * u,
        -0.22 * u,
        -2.25 * u,
      );
      ctx.lineTo(0.28 * u, 1.85 * u);
      ctx.bezierCurveTo(
        0.36 * u,
        2.45 * u,
        -0.35 * u,
        2.7 * u,
        -0.58 * u,
        2.2 * u,
      );
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(-0.55 * u, 2.15 * u, 0.18 * u, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    function drawNotation(staff: Staff, alpha: number) {
      const rx = lineSpacing * 0.45;
      const ry = lineSpacing * 0.32;
      const stemHeight = lineSpacing * 3.0;
      const inkStyle = `rgba(${preset.inkRgb}, ${alpha})`;

      const computed: ComputedNote[] = staff.notes.map((note) => {
        const y = getPitchY(staff, note.step, note.x);
        const stemUp = note.step < 4;
        const stemX = Math.round(note.x + (stemUp ? rx - 0.5 : -rx + 0.5)) + 0.5;
        const stemTipY = y + (stemUp ? -stemHeight : stemHeight);
        return { ...note, y, stemUp, stemX, stemTipY };
      });

      const beamGroups: Record<string, ComputedNote[]> = {};
      for (let i = 0; i < computed.length; i++) {
        const n = computed[i];
        if (n.beamGroup) {
          if (!beamGroups[n.beamGroup]) beamGroups[n.beamGroup] = [];
          beamGroups[n.beamGroup].push(n);
        }
      }

      ctx.strokeStyle = inkStyle;
      ctx.lineCap = "butt";

      const groups = Object.values(beamGroups);
      for (let g = 0; g < groups.length; g++) {
        const group = groups[g];
        if (group.length < 2) continue;

        let stepSum = 0;
        for (let i = 0; i < group.length; i++) stepSum += group[i].step;
        const groupStemUp = stepSum / group.length < 4;

        for (let i = 0; i < group.length; i++) {
          group[i].stemUp = groupStemUp;
          group[i].stemX =
            Math.round(group[i].x + (groupStemUp ? rx - 0.5 : -rx + 0.5)) + 0.5;
        }

        const first = group[0];
        const last = group[group.length - 1];
        let yStart = first.y + (groupStemUp ? -stemHeight : stemHeight);
        let yEnd = last.y + (groupStemUp ? -stemHeight : stemHeight);

        const maxSlope = 0.22 * (last.stemX - first.stemX);
        if (Math.abs(yEnd - yStart) > maxSlope) {
          const mid = 0.5 * (yStart + yEnd);
          const sign = Math.sign(yEnd - yStart);
          yStart = mid - sign * maxSlope * 0.5;
          yEnd = mid + sign * maxSlope * 0.5;
        }

        const spanX = Math.max(1, last.stemX - first.stemX);
        for (let i = 0; i < group.length; i++) {
          const t = (group[i].stemX - first.stemX) / spanX;
          group[i].stemTipY = yStart + t * (yEnd - yStart);
        }

        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(first.stemX - 0.3, yStart);
        ctx.lineTo(last.stemX + 0.3, yEnd);
        ctx.stroke();

        if (first.type === "sixteenth") {
          const offset = groupStemUp ? 3 : -3;
          ctx.beginPath();
          ctx.moveTo(first.stemX - 0.3, yStart + offset);
          ctx.lineTo(last.stemX + 0.3, yEnd + offset);
          ctx.stroke();
        }
      }

      for (let i = 0; i < computed.length; i++) {
        const n = computed[i];

        if (n.step <= -2) {
          const ledgerY = getPitchY(staff, -2, n.x);
          ctx.strokeStyle = inkStyle;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(n.x - rx * 1.5, ledgerY);
          ctx.lineTo(n.x + rx * 1.5, ledgerY);
          ctx.stroke();
        } else if (n.step >= 10) {
          const ledgerY = getPitchY(staff, 10, n.x);
          ctx.strokeStyle = inkStyle;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(n.x - rx * 1.5, ledgerY);
          ctx.lineTo(n.x + rx * 1.5, ledgerY);
          ctx.stroke();
        }

        ctx.strokeStyle = inkStyle;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(n.stemX, n.y);
        ctx.lineTo(n.stemX, n.stemTipY);
        ctx.stroke();

        ctx.save();
        ctx.translate(n.x, n.y);
        ctx.rotate(-0.32);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);

        if (n.type === "half") {
          ctx.save();
          ctx.globalCompositeOperation = "destination-out";
          ctx.fillStyle = "rgba(0, 0, 0, 1)";
          ctx.fill();
          ctx.restore();
          ctx.strokeStyle = inkStyle;
          ctx.lineWidth = 1;
          ctx.stroke();
        } else {
          ctx.fillStyle = inkStyle;
          ctx.fill();
        }
        ctx.restore();
      }
    }

    function render() {
      ctx.clearRect(0, 0, width, height);

      if (isSpotlight && spotlightAlpha <= 0.002) {
        return;
      }

      for (let s = 0; s < staves.length; s++) {
        const staff = staves[s];
        const staffAlpha =
          preset.restAlpha +
          staff.maxEnergy * (preset.maxActiveAlpha - preset.restAlpha);

        ctx.lineWidth = 1;
        ctx.lineCap = "butt";

        for (let l = 0; l < 5; l++) {
          const line = staff.lines[l];
          const baseY = line.baseY;

          for (let m = 0; m < line.segments.length; m++) {
            const seg = line.segments[m];
            const segAlpha =
              preset.restAlpha +
              seg.energy * (preset.maxActiveAlpha - preset.restAlpha);
            ctx.strokeStyle = `rgba(${preset.inkRgb}, ${segAlpha})`;

            ctx.beginPath();
            if (seg.sleeping) {
              ctx.moveTo(seg.x0, baseY);
              ctx.lineTo(seg.x1, baseY);
            } else {
              const xs = seg.xs;
              const ys = seg.ys;
              ctx.moveTo(xs[0], baseY + ys[0]);
              for (let i = 1; i < seg.count; i++) {
                ctx.lineTo(xs[i], baseY + ys[i]);
              }
            }
            ctx.stroke();
          }
        }

        ctx.strokeStyle = `rgba(${preset.inkRgb}, ${staffAlpha})`;
        ctx.lineWidth = 1;
        for (let m = 0; m < staff.barXs.length; m++) {
          const bx = staff.barXs[m];
          ctx.beginPath();
          ctx.moveTo(bx, staff.topY - 0.5);
          ctx.lineTo(bx, staff.bottomY + 0.5);
          ctx.stroke();
        }

        drawTrebleClef(staff, staffAlpha);
        drawNotation(staff, staffAlpha);
      }

      if (isSpotlight && preset.spotlightRadius) {
        const radius = preset.spotlightRadius;
        const grad = ctx.createRadialGradient(spotX, spotY, 0, spotX, spotY, radius);
        grad.addColorStop(0, `rgba(0, 0, 0, ${spotlightAlpha})`);
        grad.addColorStop(0.45, `rgba(0, 0, 0, ${spotlightAlpha * 0.65})`);
        grad.addColorStop(0.78, `rgba(0, 0, 0, ${spotlightAlpha * 0.18})`);
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");

        ctx.save();
        ctx.globalCompositeOperation = "destination-in";
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
    }

    function animate(now: number) {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      let spotlightTransitioning = false;
      if (isSpotlight) {
        if (pointer.active) {
          spotX = pointer.x;
          spotY = pointer.y;
          spotlightAlpha += (1 - spotlightAlpha) * Math.min(1, dt * 10);
          if (spotlightAlpha > 0.995) {
            spotlightAlpha = 1;
          } else {
            spotlightTransitioning = true;
          }
        } else if (spotlightAlpha > 0) {
          spotlightAlpha = Math.max(0, spotlightAlpha - dt * 2.8);
          if (spotlightAlpha > 0.002) {
            spotlightTransitioning = true;
          } else {
            spotlightAlpha = 0;
          }
        }
      }

      const anyAwake = stepPhysics(dt);
      render();

      if (anyAwake || pointerDirty || spotlightTransitioning) {
        pointerDirty = false;
        rafId = requestAnimationFrame(animate);
      } else {
        rafId = null;
      }
    }

    function ensureRunning() {
      if (reducedMotion || rafId !== null) return;
      lastTime = performance.now();
      rafId = requestAnimationFrame(animate);
    }

    function clearPointer() {
      const wasActive = pointer.active;
      pointer.active = false;
      pointer.vx = 0;
      pointer.vy = 0;
      if (isSpotlight && (wasActive || spotlightAlpha > 0)) {
        ensureRunning();
      }
    }

    function updatePointer(clientX: number, clientY: number) {
      if (reducedMotion || !canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;

      if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
        clearPointer();
        return;
      }

      if (!pointer.active) {
        pointer.prevX = x;
        pointer.prevY = y;
        pointer.vx = 0;
        pointer.vy = 0;
      } else {
        pointer.vx = Math.max(-40, Math.min(40, x - pointer.prevX));
        pointer.vy = Math.max(-40, Math.min(40, y - pointer.prevY));
        pointer.prevX = x;
        pointer.prevY = y;
      }

      pointer.x = x;
      pointer.y = y;
      pointer.active = true;
      pointerDirty = true;
      ensureRunning();
    }

    function syncSize() {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const newW = rect.width;
      const newH = rect.height;
      if (
        newW > 0 &&
        newH > 0 &&
        (Math.abs(newW - width) > 0.5 || Math.abs(newH - height) > 0.5)
      ) {
        width = newW;
        height = newH;
        buildStaves();
        render();
      }
    }

    const onMouseMove = (e: MouseEvent) => updatePointer(e.clientX, e.clientY);
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        updatePointer(e.touches[0].clientX, e.touches[0].clientY);
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        updatePointer(e.touches[0].clientX, e.touches[0].clientY);
      }
    };
    const onReducedMotionChange = (e: MediaQueryListEvent) => {
      reducedMotion = e.matches;
      if (reducedMotion) {
        clearPointer();
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        buildStaves();
        render();
      }
    };

    const resizeObserver = new ResizeObserver(syncSize);
    resizeObserver.observe(canvas);
    syncSize();

    window.addEventListener("mousemove", onMouseMove, { passive: true });
    document.addEventListener("mouseleave", clearPointer);
    window.addEventListener("blur", clearPointer);
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("touchend", clearPointer, { passive: true });
    window.addEventListener("touchcancel", clearPointer, { passive: true });
    reducedMotionQuery.addEventListener("change", onReducedMotionChange);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      window.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseleave", clearPointer);
      window.removeEventListener("blur", clearPointer);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", clearPointer);
      window.removeEventListener("touchcancel", clearPointer);
      reducedMotionQuery.removeEventListener("change", onReducedMotionChange);
    };
  }, [variant]);

  if (mode === "sticky") {
    return (
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 z-0 overflow-clip ${className}`.trim()}
      >
        <div className="sticky top-0 h-screen w-full">
          <canvas
            ref={canvasRef}
            className="block h-full w-full bg-transparent"
          />
        </div>
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 z-0 block h-full w-full bg-transparent ${className}`.trim()}
    />
  );
}
