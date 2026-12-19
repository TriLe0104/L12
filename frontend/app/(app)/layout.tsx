"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect } from "react";

import { Avatar } from "@/components/Avatar";
import { BrandMark } from "@/components/Brand";
import { HolidaySnow, PageOrnaments, RailDress, RailForest, RailSnow } from "@/components/HolidayDress";
import { LootDock } from "@/components/LootDock";
import { P5Messenger } from "@/components/P5Messenger";
import { canAdministerPeople, useAuth } from "@/lib/auth";
import { ensureStageBg } from "@/lib/stageBg";
import { bounceKvmIframe } from "@/lib/kvmFrame";
import { useUiTheme } from "@/lib/ui-theme";
import type { User } from "@/lib/types";
import "@/app/scc-theme.css";
import "@/app/christmas-theme.css";

const IconPlan = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3" y="3" width="7.5" height="18" rx="1" fill="none" stroke="currentColor" strokeWidth="1.6" />
    <rect x="13.5" y="3" width="7.5" height="8" rx="1" fill="currentColor" />
    <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);
const IconCluster = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3" y="3" width="7" height="7" rx="1.2" fill="currentColor" />
    <rect x="14" y="3" width="7" height="7" rx="1.2" fill="currentColor" opacity="0.7" />
    <rect x="3" y="14" width="7" height="7" rx="1.2" fill="currentColor" opacity="0.7" />
    <rect x="14" y="14" width="7" height="7" rx="1.2" fill="currentColor" />
  </svg>
);
const IconNet = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="5" r="2.2" fill="currentColor" />
    <circle cx="5" cy="18" r="2.2" fill="currentColor" />
    <circle cx="19" cy="18" r="2.2" fill="currentColor" />
    <path d="M12 7.2 5.8 16.2M12 7.2l6.2 9" fill="none" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);
const IconProv = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3v10" fill="none" stroke="currentColor" strokeWidth="1.8" />
    <path d="M8 9.5 12 13.5 16 9.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
    <path d="M5 17.5h14v3H5z" fill="currentColor" />
  </svg>
);
const IconLps = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M13 2 4 14h7l-1 8 10-14h-7z" fill="currentColor" />
  </svg>
);
const IconTest = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 3h6v2l-1.2 2.2v5.3L18 19.5H6l4.2-7V7.2L9 5z" fill="none" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);
const IconUser = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="8" r="3.2" fill="currentColor" />
    <path d="M5 19c1.2-3.4 3.6-5 7-5s5.8 1.6 7 5" fill="none" stroke="currentColor" strokeWidth="1.7" />
  </svg>
);
const IconBook = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6 4.5h9.5A2.5 2.5 0 0 1 18 7v12.5H8.2A2.2 2.2 0 0 0 6 21.7z" fill="none" stroke="currentColor" strokeWidth="1.6" />
    <path d="M6 4.5v17.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);
const IconPredict = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 16.5 9 11l3 2.5 7-8" fill="none" stroke="currentColor" strokeWidth="1.7" />
    <path d="M4 19h16" fill="none" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);
const IconGear = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="1.7" />
    <path
      d="M12 3.5 13.2 6l2.6.4 1.5 2.2-.8 2.5 1.6 2.1-1.6 2.1.8 2.5-1.5 2.2-2.6.4L12 20.5 10.8 18l-2.6-.4-1.5-2.2.8-2.5L5.9 10.8l1.6-2.1-.8-2.5L8.2 6.4l2.6-.4z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
    />
  </svg>
);

const navFor = (user: User | null) => [
  { href: "/cluster", label: "Cluster", icon: <IconCluster /> },
  { href: "/planner", label: "Planner", icon: <IconPlan /> },
  { href: "/predict", label: "Prediction", icon: <IconPredict /> },
  { href: "/maxlps", label: "Dynamic Power", icon: <IconLps /> },
  { href: "/network", label: "Network", icon: <IconNet /> },
  { href: "/provision", label: "Provision", icon: <IconProv /> },
  { href: "/testing", label: "Testing", icon: <IconTest /> },
  { href: "/knowledge", label: "Knowledge", icon: <IconBook /> },
  { href: "/settings", label: "Settings", icon: <IconGear /> },
  { href: "/users", label: canAdministerPeople(user) ? "Users" : "Profile", icon: <IconUser /> },
];

const SCC_NAV = new Set(["/cluster", "/planner", "/predict", "/maxlps", "/provision", "/knowledge", "/settings", "/users"]);

let devNavTimer = 0;

/** Dev compiles can finish and then drop the client transition. A hard load
 * is the backup. It waits until that response has actually landed, so a slow
 * compile is not thrown away and started over. */
function armDevNav(href: string) {
  if (process.env.NODE_ENV !== "development") return;
  window.clearInterval(devNavTimer);
  const started = performance.now();
  let doneAt = 0;
  devNavTimer = window.setInterval(() => {
    const path = window.location.pathname;
    if (path === href || path.startsWith(`${href}/`)) {
      window.clearInterval(devNavTimer);
      return;
    }
    const elapsed = performance.now() - started;
    const answered = performance.getEntriesByType("resource").some((entry) => {
      const resource = entry as PerformanceResourceTiming;
      return resource.name.includes(href) && resource.responseEnd > 0 && resource.startTime >= started - 50;
    });
    if (answered && doneAt === 0) doneAt = performance.now();
    const dropped = doneAt > 0 && performance.now() - doneAt > 900;
    if (dropped || elapsed > 15000) {
      window.clearInterval(devNavTimer);
      window.location.assign(href);
    }
  }, 400);
}

function isSccTheme(theme: string) {
  if (theme === "scc") return true;
  if (typeof document === "undefined") return false;
  return document.documentElement.getAttribute("data-theme") === "scc";
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, loading, signOut } = useAuth();
  const { theme } = useUiTheme();
  const pathname = usePathname();
  const router = useRouter();
  const items = navFor(user);
  const kvmFrame = bounceKvmIframe();

  useEffect(() => {
    ensureStageBg();
  }, []);

  useEffect(() => {
    // Drop the previous navigation watchdog when the route changes.
    if (process.env.NODE_ENV === "development") window.clearInterval(devNavTimer);
  }, [pathname]);

  useEffect(() => {
    if (bounceKvmIframe()) return;
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);

  useEffect(() => {
    if (bounceKvmIframe()) return;
    if (!user || !isSccTheme(theme)) return;
    if (![...SCC_NAV].some((href) => pathname.startsWith(href))) {
      router.replace("/maxlps");
    }
  }, [theme, user, pathname, router]);

  if (kvmFrame) {
    return <div className="empty">Opening BMC…</div>;
  }

  if (loading || !user) {
    return <div className="empty">Loading…</div>;
  }

  return (
    <div className="shell">
      <aside className="rail">
        <RailForest />
        <RailSnow />
        <RailDress />
        <div className="brand">
          <BrandMark size={32} />
        </div>

        {items.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="nav-link"
            data-active={pathname.startsWith(item.href)}
            data-scc-hide={SCC_NAV.has(item.href) ? undefined : "true"}
            title={item.label}
            prefetch={false}
            onClick={() => armDevNav(item.href)}
          >
            <span className="nav-ico">{item.icon}</span>
            <span className="nav-label">{item.label}</span>
          </Link>
        ))}
        <div className="rail-mona" />

        <div className="rail-foot">
          <Avatar initials={user.initials} avatarUrl={user.avatar_url} title={user.name} />
          <div className="rail-user">
            <b>{user.name}</b>
            <small>{user.role}</small>
          </div>
          <LootDock />
          <button className="icon-btn" onClick={signOut} title="Sign out" aria-label="Sign out">
            ⏻
          </button>
        </div>
      </aside>

      <main className="main">
        <PageOrnaments />
        <HolidaySnow />
        {children}
      </main>
      <Suspense fallback={null}>
        <P5Messenger />
      </Suspense>
    </div>
  );
}
