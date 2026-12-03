type BrowserNavigation = {
  currentEntry: NavigationHistoryEntry | null;
  entries(): NavigationHistoryEntry[];
  traverseTo(key: string): { finished: Promise<unknown> };
};

const previousPathsKey = "__dashboardPreviousPaths";
const historyLimit = 64;

function browserNavigation() {
  return (window as Window & { navigation?: BrowserNavigation }).navigation;
}

function dashboardPath(path: string) {
  return !/^\/(?:signin|invite|onboarding|access-denied|api)(?:\/|$)/.test(path);
}

function pathOnDashboard(href: string | null) {
  if (!href) return null;
  const url = new URL(href, window.location.href);
  return url.origin === window.location.origin && dashboardPath(url.pathname)
    ? url.pathname
    : null;
}

function previousPaths(): string[] {
  const value: unknown = window.history.state?.[previousPathsKey];
  return Array.isArray(value) && value.every((path) => typeof path === "string")
    ? value
    : [];
}

let installed = false;

export function trackDashboardHistory() {
  if (typeof window === "undefined" || installed || browserNavigation()) return;
  installed = true;
  const history = window.history;
  const push = history.pushState.bind(history);
  const replace = history.replaceState.bind(history);
  const opener = pathOnDashboard(document.referrer);
  if (!history.state?.[previousPathsKey] && opener && history.length > 1) {
    replace({ ...history.state, [previousPathsKey]: [opener] }, "");
  }
  // Older browsers cannot inspect previous entries. Keep only their pathnames
  // in this entry's state so browser back, forward, and reload retain the trail.
  history.pushState = (state, unused, url) => {
    const paths = [...previousPaths(), window.location.pathname].slice(-historyLimit);
    push({ ...state, [previousPathsKey]: paths }, unused, url);
  };
  history.replaceState = (state, unused, url) => {
    replace({ ...state, [previousPathsKey]: previousPaths() }, unused, url);
  };
}

export function goBackWithinDashboard() {
  const pathname = window.location.pathname;
  const navigation = browserNavigation();
  if (navigation?.currentEntry) {
    const entries = navigation.entries();
    for (let index = navigation.currentEntry.index - 1; index >= 0; index--) {
      const entry = entries[index];
      const previous = pathOnDashboard(entry.url);
      if (!previous) break;
      if (previous === pathname) continue;
      void navigation.traverseTo(entry.key).finished.catch(() => {});
      return true;
    }
    return false;
  }

  const paths = previousPaths();
  for (let index = paths.length - 1; index >= 0; index--) {
    const previous = paths[index];
    if (!dashboardPath(previous)) break;
    if (previous === pathname) continue;
    window.history.go(index - paths.length);
    return true;
  }
  return false;
}
