import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "sage";
type Size = "md" | "lg" | "sm";

const base =
  "inline-flex items-center justify-center gap-2 font-semibold transition active:scale-[.97] active:brightness-95 disabled:opacity-45 disabled:pointer-events-none select-none touch-manipulation";
const variants: Record<Variant, string> = {
  primary: "bg-coral-strong text-on-coral hover:brightness-105",
  secondary: "bg-surface text-ink border border-line hover:bg-surface-2",
  ghost: "text-ink hover:bg-surface-2",
  danger: "bg-bad text-white",
  sage: "bg-sage text-white dark:text-paper",
};
const sizes: Record<Size, string> = {
  sm: "min-h-11 px-3.5 text-sm rounded-pill",
  md: "h-12 px-5 text-[15px] rounded-[14px]",
  lg: "h-14 px-6 text-base rounded-[16px]",
};

export function btnClass(variant: Variant = "primary", size: Size = "md", extra = "") {
  return `${base} ${variants[variant]} ${sizes[size]} ${extra}`;
}

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  children,
  ...rest
}: ComponentProps<"button"> & { variant?: Variant; size?: Size; children: ReactNode }) {
  return (
    <button className={btnClass(variant, size, className)} {...rest}>
      {children}
    </button>
  );
}

export function ButtonLink({
  href,
  variant = "primary",
  size = "md",
  className = "",
  children,
}: {
  href: string;
  variant?: Variant;
  size?: Size;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link href={href} className={btnClass(variant, size, className)}>
      {children}
    </Link>
  );
}
