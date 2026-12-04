"use client";

import { useState } from "react";
import type { CalendarItem } from "@/lib/work-management/calendar-types";
import { calendarAppearance, calendarItemsOnDay } from "@/lib/work-management/calendar-display";
import CalendarAgenda from "./CalendarAgenda";

export default function MobileMonth({
  month,
  today,
  items,
  timeZone,
  saving,
  onToggleCompleted,
}: {
  month: string;
  today: string;
  items: CalendarItem[];
  timeZone: string;
  saving: boolean;
  onToggleCompleted: (item: CalendarItem) => Promise<void>;
}) {
  const [selection, setSelection] = useState<{ month: string; day: string }>();
  const prefix = month.slice(0, 7);
  const selectedDay = selection?.month === prefix
    ? selection.day
    : today.startsWith(prefix)
      ? today
      : `${prefix}-01`;
  const first = new Date(`${prefix}-01T12:00:00Z`);
  const year = first.getUTCFullYear();
  const monthIndex = first.getUTCMonth();
  const days = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const offset = first.getUTCDay();
  const cellCount = Math.ceil((offset + days) / 7) * 7;
  return (
    <div className="space-y-4 md:hidden" data-mobile-month>
      <section aria-label="Month days" className="border-b border-card-border pb-3">
        <div className="grid grid-cols-7 text-center text-xs text-gray-500 dark:text-gray-400">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => (
            <span key={day} className="py-2">
              {day}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {Array.from({ length: cellCount }, (_, index) => {
            const date = new Date(Date.UTC(year, monthIndex, index - offset + 1, 12));
            const day = date.toISOString().slice(0, 10);
            const outsideMonth = date.getUTCMonth() !== monthIndex;
            const entries = calendarItemsOnDay(items, day, timeZone);
            const selected = day === selectedDay;
            const label = new Intl.DateTimeFormat("en", {
              month: "long",
              day: "numeric",
              year: "numeric",
              timeZone: "UTC",
            }).format(date);
            return (
              <button
                key={day}
                type="button"
                aria-label={`${label}, ${entries.length} ${entries.length === 1 ? "event" : "events"}`}
                aria-pressed={selected}
                aria-current={day === today ? "date" : undefined}
                onClick={() => setSelection({ month: prefix, day })}
                className="flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-xl focus-visible:outline-2 focus-visible:outline-blue-500"
              >
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-medium ${selected ? "bg-blue-600 text-white" : day === today ? "text-blue-600 dark:text-blue-400" : outsideMonth ? "text-foreground/50" : ""}`}
                >
                  {date.getUTCDate()}
                </span>
                <span className="flex h-2 items-center justify-center gap-0.5" aria-hidden="true">
                  {entries.slice(0, 4).map((item) => (
                    <span
                      key={item.id}
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: calendarAppearance(item).color }}
                    />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </section>
      <CalendarAgenda
        items={items}
        timeZone={timeZone}
        selectedDay={selectedDay}
        saving={saving}
        onToggleCompleted={onToggleCompleted}
      />
    </div>
  );
}
