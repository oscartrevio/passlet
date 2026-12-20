"use client";

import { cn } from "@passlet/ui/lib/utils";
import { domAnimation, LazyMotion, m } from "motion/react";
import type { CSSProperties, MouseEvent, ReactNode } from "react";

import type { usePassEasterEgg } from "@/components/use-pass-easter-egg";
import type { PatternType } from "@/lib/data";
import {
  STRIP_H,
  STRIP_PATHS,
  STRIP_W,
  STROKE_PATTERNS,
  STROKE_WIDTH,
  SWATCH_H,
  SWATCH_PATHS,
  SWATCH_W,
} from "@/lib/patterns";

// Both sides of the pass share one box; the back is pre-rotated so the flip
// reveals it, and each side hides when it faces away. The shadow lives on the
// faces (not the wrapper) so it turns with the card and hides with its side.
const PASS_FACE =
  "absolute inset-0 flex flex-col overflow-hidden rounded-lg border-overlay soft-shadow hover:hover-soft-shadow bg-(--pass-bg) text-(--pass-text) transition-[color,background-color,box-shadow] duration-250 backface-hidden";

function CardStrip({ pattern }: { pattern: PatternType }) {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none w-full"
      fill="none"
      overflow="visible"
      style={{ color: "var(--pass-secondary)" }}
      viewBox={`0 0 ${STRIP_W} ${STRIP_H}`}
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <clipPath id="strip-clip">
          <rect
            height={STRIP_H + STROKE_WIDTH}
            width={STRIP_W}
            x="0"
            y={-STROKE_WIDTH / 2}
          />
        </clipPath>
      </defs>
      {STROKE_PATTERNS.has(pattern) ? (
        <path
          clipPath="url(#strip-clip)"
          d={STRIP_PATHS[pattern]}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.5}
          strokeWidth={STROKE_WIDTH}
        />
      ) : (
        <path
          clipPath="url(#strip-clip)"
          d={STRIP_PATHS[pattern]}
          fill="currentColor"
          fillOpacity={0.5}
          shapeRendering="crispEdges"
        />
      )}
    </svg>
  );
}

export function PatternSwatch({
  pattern,
  selected,
}: {
  pattern: PatternType;
  selected: boolean;
}) {
  return (
    <svg
      aria-hidden="true"
      height={SWATCH_H}
      viewBox={`0 0 ${SWATCH_W} ${SWATCH_H}`}
      width={SWATCH_W}
    >
      <rect
        className={cn(
          "transition-[fill] duration-150 ease-out",
          selected
            ? "fill-(--gray-a12)"
            : "fill-(--gray-a6) group-hover:fill-(--gray-a8)"
        )}
        height={SWATCH_H}
        rx={4}
        width={SWATCH_W}
      />
      {STROKE_PATTERNS.has(pattern) ? (
        <path
          d={SWATCH_PATHS[pattern]}
          fill="none"
          stroke="white"
          strokeOpacity={selected ? 0.5 : 0.7}
          strokeWidth={STROKE_WIDTH}
        />
      ) : (
        <path
          d={SWATCH_PATHS[pattern]}
          fill="white"
          fillOpacity={selected ? 0.5 : 0.7}
          shapeRendering="crispEdges"
        />
      )}
    </svg>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-xs leading-tight tracking-normal text-(--pass-text)/80 uppercase">
        {label}
      </span>
      <span className="text-xs font-semibold text-(--pass-text)">{value}</span>
    </div>
  );
}

function PassBack() {
  return (
    <>
      <div className="absolute inset-0 bg-[radial-gradient(120%_70%_at_25%_0%,rgb(255_255_255/0.12),transparent_65%)]" />
      <span className="pass-letterpress absolute inset-0 grid place-items-center text-[52px] font-semibold tracking-tighter">
        Passlet
      </span>
    </>
  );
}

function EditableField({
  label,
  value,
  onChange,
  placeholder,
  wiggle,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  wiggle?: boolean;
}) {
  return (
    <label className="flex flex-col">
      <span className="text-xs leading-tight tracking-normal text-(--pass-text)/80 uppercase">
        {label}
      </span>
      <input
        autoComplete="name"
        className={cn(
          "w-24 cursor-text rounded-xs bg-transparent text-xs font-semibold text-(--pass-text) caret-(--pass-text) transition-colors duration-300 placeholder:text-(--pass-text-subtle) placeholder:transition-colors placeholder:duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pass-text)",
          value.trim().length === 0 && "motion-safe:animate-pulse",
          wiggle && "motion-safe:animate-[wiggle_0.3s_ease-in-out]"
        )}
        maxLength={24}
        name="name"
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        type="text"
        value={value}
      />
    </label>
  );
}

type AnimationControls = ReturnType<typeof usePassEasterEgg>["flip"];

export function PassCardPreview({
  cardStyle,
  delightControls,
  flip,
  flipped,
  memberNo,
  name,
  onNameChange,
  onTap,
  pattern,
  qrSlot,
  sinceDate,
  wiggleName,
}: {
  cardStyle: CSSProperties;
  delightControls: AnimationControls;
  flip: AnimationControls;
  flipped: boolean;
  memberNo: string;
  name: string;
  onNameChange: (v: string) => void;
  onTap: (e: MouseEvent<HTMLElement>) => void;
  pattern: PatternType;
  qrSlot?: ReactNode;
  sinceDate: string;
  wiggleName: boolean;
}) {
  return (
    <LazyMotion features={domAnimation}>
      <m.div
        animate={delightControls}
        className="relative mx-auto aspect-181/251 w-full max-w-64 cursor-pointer select-none motion-reduce:cursor-auto md:mx-0 md:w-64"
        initial={false}
        onClick={onTap}
        style={{ ...cardStyle, transformPerspective: 800 }}
      >
        <m.div
          animate={flip}
          className="size-full transform-3d"
          initial={false}
          style={{ transformPerspective: 1200 }}
        >
          <div className={PASS_FACE} inert={flipped}>
            <div className="flex items-start justify-between p-3">
              <span className="font-semibold">Passlet</span>
              <div className="flex flex-col items-end">
                <span className="text-xs leading-tight tracking-tight text-(--pass-text)/80 uppercase">
                  ID
                </span>
                <span className="text-xs leading-[1.2] font-medium tabular-nums">
                  {memberNo}
                </span>
              </div>
            </div>

            <CardStrip pattern={pattern} />

            <div className="flex flex-col gap-1 p-3">
              <div className="flex justify-between">
                <EditableField
                  label="Member"
                  onChange={onNameChange}
                  placeholder="Your Name"
                  value={name}
                  wiggle={wiggleName}
                />
                <Field label="Since" value={sinceDate} />
              </div>
            </div>

            <div className="mt-auto flex justify-center pb-3">
              <div className="size-24 overflow-hidden rounded-sm bg-white">
                {qrSlot}
              </div>
            </div>
          </div>

          <div className={cn(PASS_FACE, "rotate-y-180")} inert={!flipped}>
            <PassBack />
          </div>
        </m.div>
      </m.div>
    </LazyMotion>
  );
}
