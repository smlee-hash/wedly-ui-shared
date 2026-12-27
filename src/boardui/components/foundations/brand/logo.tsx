"use client";

import Image from "next/image";
import { cx } from "@wedly/ui-shared/boardui/utils/cx";
import { WedlyLogoMark } from "@wedly/ui-shared/boardui/wedly-wrappers";

/** WEDLY brand mark (replaces BoardUI mark at the exact same 24 / 32 / 40px scale).
 *  Pass `original` inside 1:1 comparison previews to inspect the untouched BoardUI asset. */
export function Logo({
  size = 32,
  mono = false,
  original = false,
  className,
}: {
  size?: number;
  mono?: boolean;
  original?: boolean;
  className?: string;
}) {
  if (!original) {
    return <WedlyLogoMark size={size} mono={mono} className={className} />;
  }

  if (mono) {
    return (
      <>
        <Image
          src="/brand/boardui_logo_blackandwhite.png"
          alt="BoardUI"
          width={size}
          height={size}
          className={cx("theme-logo-light shrink-0", className)}
          priority
        />
        <Image
          src="/brand/boardui_logo_blackandwhite_dark.png"
          alt="BoardUI"
          width={size}
          height={size}
          className={cx("theme-logo-dark shrink-0", className)}
          priority
        />
      </>
    );
  }

  return (
    <Image
      src="/brand/boardui_logo.png"
      alt="BoardUI"
      width={size}
      height={size}
      className={cx("shrink-0", className)}
      priority
    />
  );
}

/** Theme-aware WEDLY Pro mark (preserves BoardUI ProLogo sizing and accessibility contract). */
export function ProLogo({
  size = 36,
  className,
  decorative = false,
  priority = false,
  original = false,
}: {
  size?: number;
  className?: string;
  decorative?: boolean;
  priority?: boolean;
  original?: boolean;
}) {
  if (!original) {
    return (
      <span aria-hidden={decorative ? true : undefined} className={cx("inline-flex shrink-0 items-center", className)}>
        <WedlyLogoMark size={size} />
      </span>
    );
  }

  const alt = decorative ? "" : "BoardUI Pro";

  return (
    <>
      <Image
        src="/brand/boardui_pro.png"
        alt={alt}
        width={size}
        height={size}
        className={cx("theme-logo-light shrink-0 object-contain", className)}
        priority={priority}
      />
      <Image
        src="/brand/boardui_pro_dark.png"
        alt={alt}
        width={size}
        height={size}
        className={cx("theme-logo-dark shrink-0 object-contain", className)}
        priority={priority}
      />
    </>
  );
}
