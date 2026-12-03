"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { goBackWithinDashboard, trackDashboardHistory } from "@/lib/dashboard-history";

// Register before App Router starts writing history during hydration.
trackDashboardHistory();

export function useDashboardBack(fallback: string) {
  const router = useRouter();
  return () => {
    if (
      !goBackWithinDashboard() &&
      fallback !== window.location.pathname + window.location.search + window.location.hash
    )
      router.replace(fallback);
  };
}

export default function DashboardBackLink({
  href,
  className,
  children = "← Back",
}: {
  href: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <Link
      href={href}
      className={className}
      replace
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) return;
        if (goBackWithinDashboard()) event.preventDefault();
      }}
    >
      {children}
    </Link>
  );
}
