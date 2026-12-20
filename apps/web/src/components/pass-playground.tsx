"use client";

import { Button } from "@passlet/ui/components/button";
import { cn } from "@passlet/ui/lib/utils";
import type { SoundPatch } from "@web-kits/audio";
import { usePatch } from "@web-kits/audio/react";
import { useAnimationControls, useReducedMotion } from "motion/react";
import { useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

import { createPassAction } from "@/actions/create-pass";
import { setPassletColor } from "@/actions/set-color";
import { PassCardPreview, PatternSwatch } from "@/components/pass-card-preview";
import { usePassEasterEgg } from "@/components/use-pass-easter-egg";
import { AppleWalletIcon, GoogleWalletIcon } from "@/components/wallet-icons";
import { COLORS, PATTERNS } from "@/lib/data";
import type { ColorValue, PatternType } from "@/lib/data";
import { captureStripImages } from "@/lib/patterns";
import type { WalletProvider } from "@/types/pass";

import minimalPatch from "../../.web-kits/minimal.json";

type CreateStatus =
  | { kind: "idle" }
  | { kind: "creating" }
  | { kind: "created"; provider: WalletProvider }
  | { kind: "failed" };

function createButtonLabel(status: CreateStatus): string {
  switch (status.kind) {
    case "creating": {
      return "Adding...";
    }
    case "created": {
      return status.provider === "apple"
        ? "Pass Downloaded"
        : "Opened in Google Wallet";
    }
    case "failed": {
      return "Couldn't Add Pass";
    }
    case "idle": {
      return "Add to Wallet";
    }
    default: {
      const unreachable: never = status;
      return unreachable;
    }
  }
}

function buildSnippet({
  activeColor,
  member,
  memberNo,
  pattern,
  provider,
  sinceDate,
}: {
  activeColor: (typeof COLORS)[number];
  member: string;
  memberNo: string;
  pattern: PatternType;
  provider: WalletProvider;
  sinceDate: string;
}): string {
  const providerConfig =
    provider === "apple"
      ? `apple: {
    icon: iconBytes,
    logoText: "Passlet",
    foregroundColor: "${activeColor.text}",
    labelColor: "${activeColor.text}",
  },`
      : `google: {
    logo: "https://example.com/logo.png",
    issuerName: "Passlet",
  },`;

  return `import { field, Wallet } from "passlet";

const wallet = new Wallet({
  ${provider === "apple" ? "apple: appleCredentials" : "google: googleCredentials"},
});

const card = wallet.loyalty({
  id: "passlet-${activeColor.value}-${pattern}",
  name: "Passlet",
  color: "${activeColor.color}",
  ${providerConfig}
  fields: [
    field.header("memberId", "ID"),
    field.secondary("member", "Member"),
    field.secondary("since", "Since"),
  ],
});

const pass = await card.create({
  serialNumber: "member-${memberNo}",
  values: {
    memberId: "${memberNo}",
    member: ${JSON.stringify(member)},
    since: "${sinceDate}",
  },
  barcode: { format: "QR", value: "member-${memberNo}" },
});`;
}

function delay(ms: number): Promise<undefined> {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  setTimeout(() => resolve(undefined), ms);
  return promise;
}

function AddToWalletButton({
  created,
  creating,
  disabled,
  status,
}: {
  created: boolean;
  creating: boolean;
  disabled: boolean;
  status: CreateStatus;
}) {
  return (
    <Button
      aria-busy={creating}
      aria-disabled={disabled}
      className="mt-auto"
      type="submit"
    >
      <span className="relative size-4">
        <span
          className={cn(
            "absolute inset-0 flex items-center justify-center transition-[opacity,filter,scale] duration-300 ease-out will-change-[opacity,filter,scale] motion-reduce:scale-100 motion-reduce:blur-none",
            created
              ? "blur-0 scale-100 opacity-100"
              : "scale-[0.25] opacity-0 blur-sm"
          )}
        >
          <svg
            aria-hidden="true"
            fill="currentColor"
            height="16"
            viewBox="0 0 640 640"
            width="16"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path d="M320 576C178.6 576 64 461.4 64 320C64 178.6 178.6 64 320 64C461.4 64 576 178.6 576 320C576 461.4 461.4 576 320 576zM438 209.7C427.3 201.9 412.3 204.3 404.5 215L285.1 379.2L233 327.1C223.6 317.7 208.4 317.7 199.1 327.1C189.8 336.5 189.7 351.7 199.1 361L271.1 433C276.1 438 282.9 440.5 289.9 440C296.9 439.5 303.3 435.9 307.4 430.2L443.3 243.2C451.1 232.5 448.7 217.5 438 209.7z" />
          </svg>
        </span>
        <span
          className={cn(
            "absolute inset-0 flex items-center justify-center transition-[opacity,filter,scale] duration-300 ease-out will-change-[opacity,filter,scale] motion-reduce:scale-100 motion-reduce:blur-none",
            created
              ? "scale-[0.25] opacity-0 blur-sm"
              : "blur-0 scale-100 opacity-100"
          )}
        >
          <svg
            aria-hidden="true"
            fill="currentColor"
            height="16"
            viewBox="0 0 640 640"
            width="16"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path d="M128 96C92.7 96 64 124.7 64 160L64 448C64 483.3 92.7 512 128 512L512 512C547.3 512 576 483.3 576 448L576 256C576 220.7 547.3 192 512 192L136 192C122.7 192 112 181.3 112 168C112 154.7 122.7 144 136 144L520 144C533.3 144 544 133.3 544 120C544 106.7 533.3 96 520 96L128 96zM480 320C497.7 320 512 334.3 512 352C512 369.7 497.7 384 480 384C462.3 384 448 369.7 448 352C448 334.3 462.3 320 480 320z" />
          </svg>
        </span>
      </span>
      <span aria-live="polite">{createButtonLabel(status)}</span>
    </Button>
  );
}

// SAFETY: `minimal.json` is the repository's authored `@web-kits/audio` patch
// schema; JSON imports widen string literals to `string`.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- JSON module widens string literal enums in SoundPatch
const SOUND_PATCH = minimalPatch as unknown as SoundPatch;

function PassStyleControls({
  color,
  onColorChange,
  onPatternChange,
  onProviderChange,
  pattern,
  provider,
}: {
  color: ColorValue;
  onColorChange: (value: ColorValue) => void;
  onPatternChange: (value: PatternType) => void;
  onProviderChange: (value: WalletProvider) => void;
  pattern: PatternType;
  provider: WalletProvider;
}) {
  return (
    <>
      <div className="flex flex-col gap-2">
        <p
          className="text-xs font-medium text-(--gray-a11)"
          id="pass-color-label"
        >
          Background Color
        </p>
        <div
          aria-labelledby="pass-color-label"
          className="flex flex-wrap gap-1.5"
          role="radiogroup"
        >
          {COLORS.map((c) => {
            const isSelected = color === c.value;
            const swatchStyle: CSSProperties & Record<`--${string}`, string> = {
              backgroundColor: c.color,
              "--swatch": c.color,
            };
            return (
              <label
                className="border-overlay relative size-5 cursor-pointer rounded-sm transition-transform duration-150 ease-out forced-color-adjust-none after:absolute after:-inset-[3px] after:content-[''] active:scale-[0.96] has-checked:shadow-[inset_0_0_0_2px_#F5F5F5,0_0_0_2px_var(--swatch)] has-focus-visible:outline-2 has-focus-visible:outline-offset-4 has-focus-visible:outline-(--gray-a11) forced-colors:has-checked:shadow-[inset_0_0_0_2px_Canvas,0_0_0_2px_CanvasText] forced-colors:has-focus-visible:outline-[color:Highlight]"
                key={c.value}
                style={swatchStyle}
              >
                <input
                  checked={isSelected}
                  className="sr-only"
                  name="pass-color"
                  onChange={() => onColorChange(c.value)}
                  type="radio"
                  value={c.value}
                />
                <span className="sr-only">{c.label}</span>
              </label>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <p
          className="text-xs font-medium text-(--gray-a11)"
          id="pass-pattern-label"
        >
          Pattern
        </p>
        <div
          aria-labelledby="pass-pattern-label"
          className="flex gap-1.5"
          role="radiogroup"
        >
          {PATTERNS.map((p) => {
            const isSelected = pattern === p.value;
            return (
              <label
                className="group border-overlay relative cursor-pointer overflow-hidden rounded transition-transform duration-150 ease-out forced-color-adjust-none active:scale-[0.96] has-focus-visible:outline-2 has-focus-visible:outline-offset-4 has-focus-visible:outline-(--gray-a11) forced-colors:has-checked:shadow-[0_0_0_2px_CanvasText] forced-colors:has-focus-visible:outline-[color:Highlight]"
                key={p.value}
              >
                <input
                  checked={isSelected}
                  className="sr-only"
                  name="pass-pattern"
                  onChange={() => onPatternChange(p.value)}
                  type="radio"
                  value={p.value}
                />
                <span className="sr-only">{p.label}</span>
                <PatternSwatch pattern={p.value} selected={isSelected} />
              </label>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <p
          className="text-xs font-medium text-(--gray-a11)"
          id="pass-provider-label"
        >
          Wallet Provider
        </p>
        <div
          aria-labelledby="pass-provider-label"
          className="flex gap-1.5"
          role="radiogroup"
        >
          <label className="border-shadow relative flex h-7 w-12 cursor-pointer items-center justify-center rounded-md text-(--gray-a12) transition-[scale,background-color,color] duration-150 ease-out not-has-checked:hover:bg-(--gray-a4) active:scale-[0.96] has-checked:bg-(--gray-a12) has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--gray-a11) forced-colors:has-checked:bg-[Highlight] forced-colors:has-checked:text-[HighlightText]">
            <input
              checked={provider === "apple"}
              className="sr-only"
              name="pass-provider"
              onChange={() => onProviderChange("apple")}
              type="radio"
              value="apple"
            />
            <span className="sr-only">Apple Wallet</span>
            <AppleWalletIcon />
          </label>

          <label className="border-shadow relative flex h-7 w-12 cursor-pointer items-center justify-center rounded-md text-(--gray-a12) transition-[scale,background-color,color] duration-150 ease-out not-has-checked:hover:bg-(--gray-a4) active:scale-[0.96] has-checked:bg-(--gray-a12) has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--gray-a11) forced-colors:has-checked:bg-[Highlight] forced-colors:has-checked:text-[HighlightText]">
            <input
              checked={provider === "google"}
              className="sr-only"
              name="pass-provider"
              onChange={() => onProviderChange("google")}
              type="radio"
              value="google"
            />
            <span className="sr-only">Google Wallet</span>
            <GoogleWalletIcon />
          </label>
        </div>
      </div>
    </>
  );
}

export function PassPlayground({
  memberNo,
  sinceDate,
  initialColor = "blue",
  qrSlot,
}: {
  memberNo: string;
  sinceDate: string;
  initialColor?: ColorValue;
  qrSlot?: ReactNode;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<ColorValue>(initialColor);
  const [pattern, setPattern] = useState<PatternType>("waves");
  const [provider, setProvider] = useState<WalletProvider>("apple");
  const [status, setStatus] = useState<CreateStatus>({ kind: "idle" });
  const [wiggleName, setWiggleName] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const labelResetRef = useRef<number>(undefined);
  const creating = status.kind === "creating";
  const created = status.kind === "created";
  const shouldReduceMotion = useReducedMotion();
  const delightControls = useAnimationControls();

  const sounds = usePatch(SOUND_PATCH);

  const playSound = (soundName: string) => {
    if (sounds.ready) {
      sounds.play(soundName);
    }
  };

  const activeColor = COLORS.find((c) => c.value === color) ?? COLORS[5];

  const triggerDelight = () => {
    if (shouldReduceMotion) {
      return;
    }
    void delightControls.start({
      y: [0, -1, 0],
      scale: [1, 1.008, 1],
      transition: { duration: 0.25, ease: "easeInOut" },
    });
  };

  const handleCopyCode = async () => {
    const snippet = buildSnippet({
      activeColor,
      member: name.trim() || "Jane Doe",
      memberNo,
      pattern,
      provider,
      sinceDate,
    });
    clearTimeout(copyTimerRef.current);
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedCode(true);
      copyTimerRef.current = setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setCopiedCode(false);
    }
  };

  const handleColorChange = (value: ColorValue) => {
    if (value === color) {
      return;
    }
    setColor(value);
    playSound("select");
    triggerDelight();
    void setPassletColor(value);
  };

  const handlePatternChange = (value: PatternType) => {
    if (value === pattern) {
      return;
    }
    setPattern(value);
    playSound("tap");
    triggerDelight();
  };

  const handleProviderChange = (value: WalletProvider) => {
    if (value === provider) {
      return;
    }
    setProvider(value);
    playSound("tap");
  };

  const { flip, flipped, handleTap } = usePassEasterEgg({
    wobble: delightControls,
    playSound,
  });

  // SAFETY: CSS custom properties (`--pass-*`) are valid CSSProperties keys at
  // runtime, though React's CSSProperties interface only lists standard keys.
  const cardStyle: CSSProperties & Record<`--${string}`, string> = {
    "--pass-bg": activeColor.color,
    "--pass-text": activeColor.text,
    "--pass-text-subtle": activeColor.subtle,
    "--pass-secondary": activeColor.secondary,
  };

  const handleCreatePass = async () => {
    if (creating) {
      return;
    }
    const trimmedName = name.trim();
    if (!trimmedName) {
      playSound("error");
      setWiggleName(true);
      setTimeout(() => setWiggleName(false), 300);
      return;
    }
    clearTimeout(labelResetRef.current);
    setStatus({ kind: "creating" });
    try {
      const banner =
        provider === "apple"
          ? captureStripImages(pattern, {
              background: activeColor.color,
              pattern: activeColor.secondary,
            })
          : undefined;
      const [result] = await Promise.all([
        createPassAction({
          provider,
          memberName: trimmedName,
          memberNo,
          since: sinceDate,
          created: new Date().toLocaleString("en-US", {
            dateStyle: "long",
            timeStyle: "short",
          }),
          colorValue: color,
          pattern,
          banner,
        }),
        delay(400),
      ]);
      if (result.appleBytes) {
        const blob = new Blob([new Uint8Array(result.appleBytes)], {
          type: "application/vnd.apple.pkpass",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "pass.pkpass";
        a.click();
        URL.revokeObjectURL(url);
      }
      if (result.googleJwt) {
        const a = document.createElement("a");
        a.href = `https://pay.google.com/gp/v/save/${result.googleJwt}`;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.click();
      }
      setStatus({ kind: "created", provider });
      playSound("success");
    } catch {
      setStatus({ kind: "failed" });
      playSound("error");
    }
    labelResetRef.current = window.setTimeout(
      () => setStatus({ kind: "idle" }),
      2500
    );
  };

  return (
    <form
      className="flex flex-col gap-5 md:flex-row md:items-stretch md:gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void handleCreatePass();
      }}
    >
      <PassCardPreview
        cardStyle={cardStyle}
        delightControls={delightControls}
        flip={flip}
        flipped={flipped}
        memberNo={memberNo}
        name={name}
        onNameChange={setName}
        onTap={handleTap}
        pattern={pattern}
        qrSlot={qrSlot}
        sinceDate={sinceDate}
        wiggleName={wiggleName}
      />

      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <PassStyleControls
          color={color}
          onColorChange={handleColorChange}
          onPatternChange={handlePatternChange}
          onProviderChange={handleProviderChange}
          pattern={pattern}
          provider={provider}
        />

        <AddToWalletButton
          created={created}
          creating={creating}
          disabled={creating || !name.trim()}
          status={status}
        />

        <button
          className="cursor-pointer text-center text-xs font-medium text-(--gray-a11) transition-colors hover:text-(--gray-a12)"
          onClick={() => {
            void handleCopyCode();
          }}
          type="button"
        >
          {copiedCode ? "TypeScript snippet copied" : "Copy TypeScript"}
        </button>
      </div>
    </form>
  );
}
