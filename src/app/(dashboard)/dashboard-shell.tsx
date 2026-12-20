"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSelectedLayoutSegment } from "next/navigation";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";
import { AccountAccessAlert } from "@/components/layout/account-access-alert";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { cn } from "@/lib/utils";
import styles from "./dashboard-shell.module.css";

// Auth-gated dashboard shell. Extracted from the layout so the layout
// itself can stay a server component and export metadata (noindex) —
// client components can't export Next's metadata object.

function DashboardShellInner({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const isInbox = useSelectedLayoutSegment() === "inbox";
  const shellRef = useRef<HTMLDivElement>(null);
  const ready = !loading && !!user;

  // Sidebar drawer state — only used on mobile. On lg+ the sidebar is
  // always visible and this stays at `false` (ignored by the component).
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  useEffect(() => {
    if (!loading && !user) {
      router.push("/login");
    }
  }, [user, loading, router]);

  useEffect(() => {
    const shell = shellRef.current;
    const viewport = window.visualViewport;
    if (!isInbox || !ready || !shell || !viewport) return;

    const syncVisibleHeight = () => {
      // Let the browser handle pinch zoom. At the normal scale, cap the
      // inbox by the visible height when the keyboard reduces it.
      if (viewport.scale === 1 && viewport.height > 0) {
        shell.style.setProperty("--crm-inbox-visible-height", `${viewport.height}px`);
      } else {
        shell.style.removeProperty("--crm-inbox-visible-height");
      }
    };

    syncVisibleHeight();
    viewport.addEventListener("resize", syncVisibleHeight);
    return () => {
      viewport.removeEventListener("resize", syncVisibleHeight);
      shell.style.removeProperty("--crm-inbox-visible-height");
    };
  }, [isInbox, ready]);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          <p className="text-sm text-muted-foreground">Loading...</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div
      ref={shellRef}
      className={cn(
        "flex overflow-hidden bg-background",
        isInbox ? styles.inboxShell : "h-screen",
      )}
    >
      {/* Reports this tab's online/away presence once we know a user is
          signed in. Headless — renders nothing. */}
      <PresenceHeartbeat />
      <Sidebar open={sidebarOpen} onClose={closeSidebar} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <Header onOpenSidebar={() => setSidebarOpen(true)} />
        <main
          className={cn(
            "min-h-0 min-w-0 flex-1",
            isInbox
              ? "flex flex-col overflow-hidden [&>[role=alert]]:shrink-0"
              : "overflow-y-auto p-4 sm:p-6",
          )}
        >
          {/* Above every page: writes are being rejected and here's why.
              Renders nothing unless the account/role failed to resolve. */}
          <AccountAccessAlert />
          {children}
        </main>
      </div>
    </div>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <DashboardShellInner>{children}</DashboardShellInner>
    </AuthProvider>
  );
}
