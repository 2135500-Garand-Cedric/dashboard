"use client";
import { NotificationBell } from "@/components/notifications/NotificationInbox";
import SearchTrigger from "@/components/search/SearchTrigger";
import MobileQuickActions from "@/components/MobileQuickActions";
import { memberCanVisit } from "@/lib/accounts/capabilities";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCapability } from "@/context/AccessContext";
import { useState } from "react";
import {
  HomeIcon,
  PencilSquareIcon,
  BookOpenIcon,
  Cog6ToothIcon,
  DocumentTextIcon,
  FolderIcon,
  ChartPieIcon,
  XMarkIcon,
  Bars3Icon,
  BanknotesIcon,
  BellIcon,
  CalendarDateRangeIcon,
  CalendarDaysIcon,
  LanguageIcon,
  ClockIcon,
  ChatBubbleLeftRightIcon,
} from "@heroicons/react/24/solid";

export default function SideMenu({
  memberPermissions,
  assistantVisible,
}: {
  memberPermissions?: readonly string[];
  assistantVisible: boolean;
}) {
  const notifications = useCapability("notifications.read"),
    search = useCapability("search.read");
  const pathname = usePathname();
  const router = useRouter();
  const contextualPath = /^\/(?:todos|my-work|projects|events|knowledge)(?:\/(?:published\/)?[1-9]\d*)?$/.test(pathname) || /^\/finance(?:\/(?:transactions\/[1-9]\d*|settings\/(?:accounts|categories|income-sources)|expenses|income))?$/.test(pathname) ||
    /^\/japanese\/(?:vocabulary(?:\/[1-9]\d*)?|statistics|categories|practice(?:\/history)?)$/.test(pathname) ||
    ["/notepad", "/knowledge/published", "/knowledge/templates"].includes(pathname);
  const pageContext = contextualPath ? pathname : null;
  const ownerNavigation = memberPermissions === undefined;
  const [isOpen, setIsOpen] = useState(false);

  const menuItems = [
    { name: "Main Dashboard", href: "/", icon: HomeIcon },
    { name: "Weekly report", href: "/weekly-report", icon: CalendarDaysIcon },
    { name: "Tasks", href: "/my-work", icon: DocumentTextIcon },
    { name: "Projects", href: "/projects", icon: FolderIcon },
    { name: "Knowledge", href: "/knowledge", icon: BookOpenIcon },
    { name: "Assistant", href: "/assistant", icon: ChatBubbleLeftRightIcon },
    { name: "Notepad", href: "/notepad", icon: PencilSquareIcon },
    { name: "Calendar", href: "/events", icon: CalendarDateRangeIcon },
    { name: "Finance", href: "/finance", icon: BanknotesIcon },
    {
      name: "Japanese Statistics",
      href: "/japanese/statistics",
      icon: ChartPieIcon,
    },
    {
      name: "Japanese Practice",
      href: "/japanese/practice",
      icon: LanguageIcon,
    },
    { name: "Notifications", href: "/notifications", icon: BellIcon },
    { name: "Logs", href: "/logs", icon: ClockIcon },
    { name: "Settings", href: "/settings", icon: Cog6ToothIcon },
  ];

  const visibleItems = menuItems.filter((item) => {
    if (item.href === "/assistant") return assistantVisible;
    return ownerNavigation || memberCanVisit(item.href, memberPermissions);
  });
  // Vocabulary-only members still need an entry point when practice is not granted.
  if (
    !ownerNavigation &&
    !memberPermissions.includes("japanese.practice") &&
    memberPermissions.includes("japanese.vocabulary.read")
  ) {
    visibleItems.splice(visibleItems.length - 1, 0, {
      name: "Vocabulary",
      href: "/japanese/vocabulary",
      icon: LanguageIcon,
    });
  }

  if (
    !ownerNavigation &&
    memberPermissions.includes("japanese.history.read") &&
    !memberPermissions.includes("japanese.practice")
  )
    visibleItems.splice(visibleItems.length - 1, 0, {
      name: "Practice history",
      href: "/japanese/practice/history",
      icon: ClockIcon,
    });

  const onMenuClick = () => {
    setIsOpen(false);
  };

  return (
    <>
      {/* Overlay for mobile */}
      {isOpen && (
        <div
          className="fixed inset-0 z-20 md:hidden"
          style={{ backgroundColor: "rgba(0,0,0,0.3)" }}
          onClick={() => setIsOpen(false)}
        />
      )}

      {/* Sidebar */}
      <div
        className={`fixed top-[var(--shell-top,0px)] left-0 w-64 shrink-0 z-30 transform transition-transform duration-300
          ${isOpen ? "translate-x-0" : "-translate-x-full"} md:translate-x-0 md:sticky md:top-[var(--shell-top,0px)] md:shadow-none flex flex-col h-[calc(100dvh-var(--shell-top,0px))] overflow-y-auto justify-between`}
        style={{
          backgroundColor: "var(--color-card-bg)",
          borderRight: "1px solid var(--color-card-border)",
        }}
      >
        <div>
          <div
            className="flex items-center justify-between p-4 border-b"
            style={{ borderColor: "var(--color-card-border)" }}
          >
            <h1
              className="text-lg font-bold"
              style={{ color: "var(--color-foreground)" }}
            >
              Dashboard Menu
            </h1>
            {notifications && <NotificationBell />}
            <button
              aria-label="Close navigation"
              className="md:hidden"
              style={{ color: "var(--color-foreground)" }}
              onClick={() => setIsOpen(false)}
            >
              <XMarkIcon className="w-6 h-6" />
            </button>
          </div>

          {search && (
            <div className="hidden px-4 pt-4 md:block">
              <SearchTrigger onOpen={() => setIsOpen(false)} />
            </div>
          )}
          <nav
            id="dashboard-navigation"
            aria-label="Dashboard navigation"
            className="p-4 space-y-2"
          >
            {visibleItems.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.name}
                  href={item.href === "/assistant" && pageContext ? `/assistant?page=${encodeURIComponent(pageContext)}` : item.href}
                  className="flex items-center p-2 rounded transition space-x-2"
                  style={{ color: "var(--color-foreground)" }}
                  onMouseOver={(e) =>
                    (e.currentTarget.style.backgroundColor = "var(--accent)/10")
                  }
                  onMouseOut={(e) =>
                    (e.currentTarget.style.backgroundColor = "transparent")
                  }
                  onClick={(event) => {
                    onMenuClick();
                    if (item.href !== "/assistant" || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                    const current = new URLSearchParams(window.location.search);
                    const context = new URLSearchParams();
                    if (pathname === "/notepad") {
                      const id = current.get("note");
                      if (id && /^[1-9]\d{0,9}$/.test(id)) context.set("note", id);
                    } else if (["/finance", "/finance/expenses", "/finance/income"].includes(pathname)) {
                      const mode = current.get("mode");
                      const dateKeys = mode === "year" ? ["mode", "year"] : mode === "month" ? ["mode", "month"]
                        : current.has("from") && current.has("to") ? ["from", "to"] : [];
                      if (!mode && dateKeys.length) context.set("mode", "custom");
                      for (const key of [...dateKeys, "account", "category", "dataset", "currency"]) {
                        const value = current.get(key);
                        if (value && /^[a-zA-Z0-9-]{1,12}$/.test(value)) context.set(key, value);
                      }
                    }
                    if (context.size) {
                      event.preventDefault();
                      router.push(`/assistant?page=${encodeURIComponent(`${pathname}?${context}`)}`);
                    }
                  }}
                >
                  <Icon className="w-5 h-5" />
                  <span>{item.name}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      </div>

      {(search || notifications || ownerNavigation) && (
        <MobileQuickActions
          navigationOpen={isOpen}
          closeNavigation={() => setIsOpen(false)}
        />
      )}
      {/* Mobile hamburger button */}
      {!isOpen && (
        <button
          aria-label="Open navigation"
          aria-expanded={isOpen}
          aria-controls="dashboard-navigation"
          className="fixed top-[calc(var(--shell-top,0px)+1rem+env(safe-area-inset-top,0px))] left-4 z-40 min-h-11 min-w-11 p-2 rounded shadow md:hidden"
          style={{
            backgroundColor: "var(--color-card-bg)",
            color: "var(--color-foreground)",
            border: "1px solid var(--color-card-border)",
          }}
          onClick={() => setIsOpen(true)}
        >
          <Bars3Icon className="w-6 h-6" />
        </button>
      )}
    </>
  );
}
