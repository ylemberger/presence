"use client";

import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/cn";
import {
  WORKSPACE_TAB_LIMIT,
  newWorkspaceTab,
  readWorkspaceState,
  workspaceHref,
  workspaceSection,
  openWorkspaceWindow,
  workspaceTitle,
  writeWorkspaceState,
  type WorkspaceTab,
} from "@/lib/ui/workspace-tabs";

type WorkspaceContextValue = {
  tabs: WorkspaceTab[];
  activeId: string;
  openSection: (href: string) => boolean;
  openAdditional: (href: string) => boolean;
  activate: (id: string) => void;
  closeTab: (id: string) => void;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function useWorkspace() {
  return useContext(WorkspaceContext);
}

function SearchSync({
  onSearch,
}: {
  onSearch: (search: string) => void;
}) {
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  useEffect(() => {
    onSearch(search);
  }, [onSearch, search]);
  return null;
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [searchReady, setSearchReady] = useState(false);
  const currentHref = workspaceHref(pathname, search);
  const onSearch = useCallback((next: string) => {
    setSearch(next);
    setSearchReady(true);
  }, []);

  const [tabs, setTabs] = useState<WorkspaceTab[]>(() => [newWorkspaceTab(currentHref)]);
  const [activeId, setActiveId] = useState(tabs[0].id);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!searchReady) return;
    const stored = readWorkspaceState();
    if (stored) {
      const matching = stored.tabs.find((tab) => tab.href === currentHref);
      if (matching) {
        setTabs(stored.tabs);
        setActiveId(matching.id);
      } else {
        const nextTabs = stored.tabs.map((tab) =>
          tab.id === stored.activeId
            ? { ...tab, href: currentHref, title: workspaceTitle(currentHref) }
            : tab
        );
        setTabs(nextTabs);
        setActiveId(stored.activeId);
      }
    } else {
      const tab = newWorkspaceTab(currentHref);
      setTabs([tab]);
      setActiveId(tab.id);
    }
    setReady(true);
    // Restore once the query string is known. Later URL changes are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchReady]);

  useEffect(() => {
    if (!ready) return;
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === activeId
          ? { ...tab, href: currentHref, title: workspaceTitle(currentHref) }
          : tab
      )
    );
  }, [activeId, currentHref, ready]);

  useEffect(() => {
    if (!ready) return;
    writeWorkspaceState({ tabs, activeId });
  }, [tabs, activeId, ready]);

  const activate = useCallback(
    (id: string) => {
      const tab = tabs.find((item) => item.id === id);
      if (!tab) return;
      setActiveId(id);
      if (tab.href !== currentHref) router.push(tab.href);
    },
    [tabs, currentHref, router]
  );

  const openSection = useCallback(
    (href: string) => {
      const section = workspaceSection(href);
      if (workspaceSection(currentHref) === section) return false;
      const existing = [...tabs].reverse().find((tab) => workspaceSection(tab.href) === section);
      if (existing) {
        setActiveId(existing.id);
        if (existing.href !== currentHref) router.push(existing.href);
        return true;
      }
      if (tabs.length >= WORKSPACE_TAB_LIMIT) {
        setNotice(`אפשר לפתוח עד ${WORKSPACE_TAB_LIMIT} חלונות. סגרי חלון כדי לפתוח עוד.`);
        return true;
      }
      const tab = newWorkspaceTab(href);
      setTabs((prev) => [...prev, tab]);
      setActiveId(tab.id);
      router.push(href);
      return true;
    },
    [tabs, currentHref, router]
  );

  const openAdditional = useCallback(
    (href: string) => {
      if (tabs.length >= WORKSPACE_TAB_LIMIT) {
        setNotice(`אפשר לפתוח עד ${WORKSPACE_TAB_LIMIT} חלונות. סגרי חלון כדי לפתוח עוד.`);
        return true;
      }
      const tab = newWorkspaceTab(href);
      setTabs((prev) => [...prev, tab]);
      setActiveId(tab.id);
      router.push(href);
      return true;
    },
    [tabs.length, router]
  );

  const closeTab = useCallback(
    (id: string) => {
      if (tabs.length <= 1) return;
      const index = tabs.findIndex((tab) => tab.id === id);
      if (index < 0) return;
      const nextTabs = tabs.filter((tab) => tab.id !== id);
      setTabs(nextTabs);
      if (id !== activeId) return;
      const fallback = nextTabs[Math.max(0, index - 1)] ?? nextTabs[0];
      setActiveId(fallback.id);
      if (fallback.href !== currentHref) router.push(fallback.href);
    },
    [tabs, activeId, currentHref, router]
  );

  const value = useMemo(
    () => ({ tabs, activeId, openSection, openAdditional, activate, closeTab }),
    [tabs, activeId, openSection, openAdditional, activate, closeTab]
  );

  return (
    <WorkspaceContext.Provider value={value}>
      <Suspense fallback={null}>
        <SearchSync onSearch={onSearch} />
      </Suspense>
      {children}
      {notice && (
        <div className="print:hidden fixed bottom-4 left-1/2 z-[80] -translate-x-1/2 rounded-lg bg-primary px-4 py-2 text-label-md text-white shadow-tactile-md">
          <button type="button" onClick={() => setNotice(null)}>
            {notice}
          </button>
        </div>
      )}
    </WorkspaceContext.Provider>
  );
}

export function WorkspaceTabBar() {
  const workspace = useWorkspace();
  if (!workspace || workspace.tabs.length === 0) return null;

  return (
    <div
      className="print:hidden flex items-center gap-1 overflow-x-auto border-t border-outline-variant/40 bg-surface-container-low px-container_padding py-1.5"
      role="tablist"
      aria-label="חלונות פתוחים"
    >
      {workspace.tabs.map((tab) => {
        const active = tab.id === workspace.activeId;
        return (
          <div
            key={tab.id}
            className={cn(
              "flex max-w-[14rem] shrink-0 items-center rounded-lg border",
              active
                ? "border-primary bg-white text-primary shadow-tactile-sm"
                : "border-transparent bg-white/70 text-on-surface-variant hover:bg-white"
            )}
          >
            <button
              type="button"
              role="tab"
              aria-selected={active}
              onClick={(event) => {
                if (event.ctrlKey || event.metaKey) {
                  openWorkspaceWindow(tab.href);
                  return;
                }
                workspace.activate(tab.id);
              }}
              className="truncate px-3 py-1.5 text-label-md font-semibold"
              title={`${tab.title}. Ctrl ולחיצה פותחת חלון נפרד`}
            >
              {tab.title}
            </button>
            {workspace.tabs.length > 1 && (
              <button
                type="button"
                onClick={() => workspace.closeTab(tab.id)}
                className="me-1 rounded-md p-1 text-on-surface-variant hover:bg-error-container/30 hover:text-error"
                aria-label={`סגרי את ${tab.title}`}
                title="סגירה"
              >
                <Icon name="close" className="text-[14px]" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
