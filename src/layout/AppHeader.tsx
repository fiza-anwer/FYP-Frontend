import { useEffect, useRef, useState } from "react";

import { Link } from "react-router";
import { useSidebar } from "../context/SidebarContext";
import { useAuth } from "../context/AuthContext";
import UserDropdown from "../components/header/UserDropdown";
import GlobalSearch from "../components/header/GlobalSearch";

function formatTenantName(name: string | undefined): string {
  if (!name) return "";
  if (name.includes("_") && !name.includes(" ")) return name;
  return name
    .replace(/_/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

const AppHeader: React.FC = () => {
  const [isApplicationMenuOpen, setApplicationMenuOpen] = useState(false);

  const { isMobileOpen, toggleSidebar, toggleMobileSidebar } = useSidebar();
  const { user, isSuperadmin } = useAuth();
  const displayName = user?.tenant_name
    ? formatTenantName(user.tenant_name)
    : isSuperadmin
    ? "Admin"
    : "";

  const handleToggle = () => {
    if (window.innerWidth >= 1024) {
      toggleSidebar();
    } else {
      toggleMobileSidebar();
    }
  };

  const toggleApplicationMenu = () => {
    setApplicationMenuOpen(!isApplicationMenuOpen);
  };

  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "k") {
        event.preventDefault();
        inputRef.current?.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  return (
    <header className="sticky top-0 z-40 flex w-full border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900 lg:border-b">
      <div className="flex flex-col items-center justify-between grow lg:flex-row lg:px-6">
        <div className="relative flex items-center justify-between w-full gap-2 px-3 py-3 border-b border-gray-200 dark:border-gray-800 sm:gap-4 lg:justify-normal lg:border-b-0 lg:px-0 lg:py-4">
          <button
            className="hidden"
            onClick={handleToggle}
            aria-label={isMobileOpen ? "Close navigation" : "Toggle Sidebar"}
          >
            {isMobileOpen ? (
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M6.21967 7.28131C5.92678 6.98841 5.92678 6.51354 6.21967 6.22065C6.51256 5.92775 6.98744 5.92775 7.28033 6.22065L11.999 10.9393L16.7176 6.22078C17.0105 5.92789 17.4854 5.92788 17.7782 6.22078C18.0711 6.51367 18.0711 6.98855 17.7782 7.28144L13.0597 12L17.7782 16.7186C18.0711 17.0115 18.0711 17.4863 17.7782 17.7792C17.4854 18.0721 17.0105 18.0721 16.7176 17.7792L11.999 13.0607L7.28033 17.7794C6.98744 18.0722 6.51256 18.0722 6.21967 17.7794C5.92678 17.4865 5.92678 17.0116 6.21967 16.7187L10.9384 12L6.21967 7.28131Z"
                  fill="currentColor"
                />
              </svg>
            ) : (
              <svg
                width="16"
                height="12"
                viewBox="0 0 16 12"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M0.583252 1C0.583252 0.585788 0.919038 0.25 1.33325 0.25H14.6666C15.0808 0.25 15.4166 0.585786 15.4166 1C15.4166 1.41421 15.0808 1.75 14.6666 1.75L1.33325 1.75C0.919038 1.75 0.583252 1.41422 0.583252 1ZM0.583252 11C0.583252 10.5858 0.919038 10.25 1.33325 10.25L14.6666 10.25C15.0808 10.25 15.4166 10.5858 15.4166 11C15.4166 11.4142 15.0808 11.75 14.6666 11.75L1.33325 11.75C0.919038 11.75 0.583252 11.4142 0.583252 11ZM1.33325 5.25C0.919038 5.25 0.583252 5.58579 0.583252 6C0.583252 6.41421 0.919038 6.75 1.33325 6.75L7.99992 6.75C8.41413 6.75 8.74992 6.41421 8.74992 6C8.74992 5.58579 8.41413 5.25 7.99992 5.25L1.33325 5.25Z"
                  fill="currentColor"
                />
              </svg>
            )}
            {/* Cross Icon */}
          </button>

          <div className="pointer-events-none absolute inset-x-3 flex min-w-0 items-center justify-center lg:hidden">
            <button
              type="button"
              data-tour="mobile-sidebar-toggle"
              aria-expanded={isMobileOpen}
              aria-label={isMobileOpen ? "Close navigation" : "Open navigation"}
              onClick={toggleMobileSidebar}
              className="pointer-events-auto absolute left-0 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-teal-200/60 bg-white text-teal-600 shadow-sm hover:bg-teal-50 dark:border-teal-800/50 dark:bg-gray-900 dark:text-teal-400 dark:hover:bg-teal-500/15"
            >
              <svg aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                {isMobileOpen ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="m6 6 12 12M18 6 6 18" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M4 6h16M4 12h16M4 18h16" />
                )}
              </svg>
            </button>
            <Link to="/dashboard" className="pointer-events-auto absolute left-1/2 flex max-w-[calc(100vw-140px)] -translate-x-1/2 items-center justify-center">
              {displayName ? (
                <span className="truncate text-center text-2xl font-bold text-gray-900 dark:text-white sm:text-3xl">
                  {displayName}
                </span>
              ) : (
                <span className="flex items-center gap-2 text-xl font-bold text-gray-900 dark:text-white">
                  <img src="/images/logo/logo-icon.svg" alt="" width={32} height={32} />
                  UniSell
                </span>
              )}
            </Link>
          </div>

          <button
            type="button"
            onClick={toggleApplicationMenu}
            aria-expanded={isApplicationMenuOpen}
            aria-label={isApplicationMenuOpen ? "Close account menu" : "Open account menu"}
            className="z-99999 ml-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sky-500 hover:bg-sky-50 hover:text-sky-600 dark:text-sky-400 dark:hover:bg-sky-500/15 lg:hidden"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M5.99902 10.4951C6.82745 10.4951 7.49902 11.1667 7.49902 11.9951V12.0051C7.49902 12.8335 6.82745 13.5051 5.99902 13.5051C5.1706 13.5051 4.49902 12.8335 4.49902 12.0051V11.9951C4.49902 11.1667 5.1706 10.4951 5.99902 10.4951ZM17.999 10.4951C18.8275 10.4951 19.499 11.1667 19.499 11.9951V12.0051C19.499 12.8335 18.8275 13.5051 17.999 13.5051C17.1706 13.5051 16.499 12.8335 16.499 12.0051V11.9951C16.499 11.1667 17.1706 10.4951 17.999 10.4951ZM13.499 11.9951C13.499 11.1667 12.8275 10.4951 11.999 10.4951C11.1706 10.4951 10.499 11.1667 10.499 11.9951V12.0051C10.499 12.8335 11.1706 13.5051 11.999 13.5051C12.8275 13.5051 13.499 12.8335 13.499 12.0051V11.9951Z"
                fill="currentColor"
              />
            </svg>
          </button>

          <GlobalSearch
            inputRef={inputRef}
            isSuperadmin={isSuperadmin}
            className="hidden lg:block w-full max-w-[430px]"
          />
        </div>
        <div
          className={`${
            isApplicationMenuOpen ? "flex" : "hidden"
          } flex-col w-full gap-4 px-5 py-4 lg:flex lg:flex-row lg:items-center lg:justify-end lg:gap-3 lg:px-0`}
        >
          <GlobalSearch isSuperadmin={isSuperadmin} className="w-full lg:hidden" />
          <div className="flex w-full items-center justify-end gap-3 lg:w-auto">
            <UserDropdown />
          </div>
        </div>
      </div>
    </header>
  );
};

export default AppHeader;
