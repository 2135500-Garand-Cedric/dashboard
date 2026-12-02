"use client";
import { useState } from "react";
import ActivityTypeSettings from "@/components/calendar/ActivityTypeSettings";
export default function ActivityTypesPage() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="rounded-lg border border-blue-400/40 px-4 py-2"
        onClick={() => setOpen(true)}
      >
        Manage activity labels and colors
      </button>
      {open && (
        <ActivityTypeSettings
          onClose={() => setOpen(false)}
          onChanged={() => {}}
        />
      )}
    </>
  );
}
