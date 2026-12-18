// A user's profile photo, or their initials on their chosen colour.
import { cn } from "@/lib/utils";

export const AVATAR_COLORS = [
  "#1a2744", // navy
  "#2cb5b0", // teal
  "#4a90e2", // blue
  "#5b6cc9", // violet
  "#27ae60", // green
  "#c87d00", // amber
  "#e74c3c", // red
  "#6b7a8c", // slate
];

export function initials(name: string | null | undefined) {
  return (
    (name ?? "")
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join("") || "·"
  );
}

/** Black or white, whichever reads better on `hex`. */
export function readableTextOn(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#fff";
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#1a2744" : "#fff";
}

export function Avatar({
  name,
  url,
  color,
  size = 36,
  className,
}: {
  name: string | null | undefined;
  url?: string | null;
  color?: string | null;
  size?: number;
  className?: string;
}) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.38) };
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- already a small, uniquely named file
      <img
        src={url}
        alt={name ?? "Profile photo"}
        width={size}
        height={size}
        className={cn("shrink-0 rounded-full object-cover", className)}
        style={style}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full font-bold",
        !color && "bg-[image:var(--brand-gradient)] text-white",
        className
      )}
      style={color ? { ...style, background: color, color: readableTextOn(color) } : style}
    >
      {initials(name)}
    </span>
  );
}
