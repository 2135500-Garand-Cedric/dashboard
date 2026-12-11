import { InboxProvider } from "@/components/notifications/InboxProvider";
import PwaRegistration from "@/components/notifications/PwaRegistration";
import { SettingsProvider } from "@/context/SettingsContext";
import { ViewStateProvider } from "@/context/ViewStateContext";
import SideMenu from "@/components/SideMenu";
import { SnackbarProvider } from "@/context/SnackbarContext";
import { MusicPlayerProvider } from "@/context/MusicPlayerContext";
import { MemoryProvider } from "@/context/MemoryContext";
import SearchProvider from "@/components/search/SearchProvider";
import { NotepadProvider } from "@/context/NotepadContext";

// Mounted in the root layout so navigation preserves the player and its iframe.
export default function AppShell({
  children,
  timeZone,
  permissions,
  assistantVisible,
}: {
  children: React.ReactNode;
  timeZone: string;
  permissions?: readonly string[];
  assistantVisible: boolean;
}) {
  return (
    <>
      {process.env.NODE_ENV === "development" && (
        <div
          data-development-banner
          className="fixed top-0 left-0 w-full bg-yellow-400 text-black text-center py-2 z-49 font-bold"
        >
          ⚠️ This is a development version of the app. This is not a production
          environment.
        </div>
      )}
      <PwaRegistration />
      <SettingsProvider initialTimeZone={timeZone}>
        <ViewStateProvider>
          <SnackbarProvider>
            <NotepadProvider>
              <InboxProvider>
                <MusicPlayerProvider>
                  <MemoryProvider>
                    <SearchProvider>
                      <div
                        className={`app-shell flex ${process.env.NODE_ENV === "development" ? "development-shell" : ""}`}
                      >
                        <SideMenu
                          memberPermissions={permissions}
                          assistantVisible={assistantVisible}
                        />
                        <main className="min-w-0 flex-1 px-4 pb-4 pt-20 md:p-6">
                          {children}
                        </main>
                      </div>
                    </SearchProvider>
                  </MemoryProvider>
                </MusicPlayerProvider>
              </InboxProvider>
            </NotepadProvider>
          </SnackbarProvider>
        </ViewStateProvider>
      </SettingsProvider>
    </>
  );
}
