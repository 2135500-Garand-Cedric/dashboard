"use client";
import { useCapability } from "@/context/AccessContext";
export default function Can({
  capability,
  children,
}: {
  capability: string;
  children: React.ReactNode;
}) {
  return useCapability(capability) ? <>{children}</> : null;
}
