import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Calendar,
  Check,
  Clock,
  LogOut,
  Monitor,
  Moon,
  Settings,
  Sun,
} from 'lucide-react';
import { authApi, usersApi } from '@/api/endpoints';
import { clearUser } from '@/store/authSlice';
import { setThemePreference } from '@/store/themeSlice';
import { MeridianLogo } from '@/components/brand/MeridianLogo';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/overlays';
import { getInitials } from '@/lib/utils';

export function AppHeader() {
  const { user } = useSelector((s) => s.auth);
  const { preference: themePref, effective: effectiveTheme } = useSelector((s) => s.theme);
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(id);
  }, []);

  const { data: notifData } = useQuery({
    queryKey: ['notifications'],
    queryFn: usersApi.notifications,
    enabled: Boolean(user),
    refetchInterval: 60000,
  });

  const notifications = notifData?.notifications || [];
  const unreadCount = notifications.filter((n) => !n.readAt).length;

  const handleLogout = async () => {
    try {
      await authApi.logout();
    } catch {
      // ignore network error on logout
    }
    dispatch(clearUser());
    queryClient.clear();
    navigate('/login');
  };

  const handleTheme = async (theme) => {
    dispatch(setThemePreference(theme));
    if (user) {
      try {
        await usersApi.updatePreferences({ appearance: { theme } });
      } catch {
        // ignore preference save error
      }
    }
  };

  const handleMarkRead = async (n) => {
    try {
      await usersApi.markNotificationRead(n._id);
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    } catch {
      // ignore
    }
    if (n.link) navigate(n.link);
  };

  const timeStr = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dateStr = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

  const navLinkClass = (path) =>
    `px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
      location.pathname === path
        ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)]'
    }`;

  return (
    <header className="sticky top-0 z-30 h-16 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/92 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link to="/" className="focus-visible:outline-none">
            <MeridianLogo />
          </Link>

          {user && (
            <nav className="hidden md:flex items-center gap-1" aria-label="Main navigation">
              <Link to="/" className={navLinkClass('/')}>
                Home
              </Link>
              <Link to="/schedule" className={navLinkClass('/schedule')}>
                Schedule
              </Link>
              <Link to="/history" className={navLinkClass('/history')}>
                History
              </Link>
            </nav>
          )}
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <div className="hidden lg:flex items-center gap-1.5 text-sm text-[var(--text-secondary)] mr-2">
            <span>{timeStr}</span>
            <span>·</span>
            <span>{dateStr}</span>
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Theme">
                {effectiveTheme === 'dark' ? (
                  <Moon className="h-[18px] w-[18px]" />
                ) : (
                  <Sun className="h-[18px] w-[18px]" />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => handleTheme('light')}>
                <Sun className="h-4 w-4" />
                <span className="flex-1">Light</span>
                {themePref === 'light' && <Check className="h-4 w-4 text-[var(--accent-primary)]" />}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleTheme('dark')}>
                <Moon className="h-4 w-4" />
                <span className="flex-1">Dark</span>
                {themePref === 'dark' && <Check className="h-4 w-4 text-[var(--accent-primary)]" />}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleTheme('system')}>
                <Monitor className="h-4 w-4" />
                <span className="flex-1">System</span>
                {themePref === 'system' && <Check className="h-4 w-4 text-[var(--accent-primary)]" />}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {user ? (
            <>
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="ghost" size="icon" className="relative" aria-label="Notifications">
                    <Bell className="h-[18px] w-[18px]" />
                    {unreadCount > 0 && (
                      <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[var(--accent-primary)]" />
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-80 p-0">
                  <div className="border-b border-[var(--border-subtle)] px-4 py-3 font-medium text-sm">
                    Notifications
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-sm text-[var(--text-muted)]">
                        No notifications yet
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n._id}
                          type="button"
                          onClick={() => handleMarkRead(n)}
                          className={`w-full text-left px-4 py-3 hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer ${
                            !n.readAt ? 'bg-[var(--accent-soft)]/40' : ''
                          }`}
                        >
                          <div className="text-sm font-medium">{n.title}</div>
                          <div className="text-xs text-[var(--text-secondary)] mt-0.5 line-clamp-2">
                            {n.body}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </PopoverContent>
              </Popover>

              <Button
                variant="ghost"
                size="icon"
                onClick={() => navigate('/settings')}
                aria-label="Settings"
              >
                <Settings className="h-[18px] w-[18px]" />
              </Button>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="Profile menu"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-xs font-semibold text-white shadow-xs transition-transform hover:scale-105 cursor-pointer"
                    style={{ backgroundColor: user.avatarColor || '#2563EB' }}
                  >
                    {getInitials(user.name)}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <div className="px-3 py-2">
                    <div className="text-sm font-semibold truncate">{user.name}</div>
                    <div className="text-xs text-[var(--text-muted)] truncate">{user.email}</div>
                  </div>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => navigate('/schedule')} className="md:hidden">
                    <Calendar className="h-4 w-4" />
                    Schedule
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate('/history')} className="md:hidden">
                    <Clock className="h-4 w-4" />
                    History
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate('/settings')}>
                    <Settings className="h-4 w-4" />
                    Personal Settings
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={handleLogout}
                    className="text-[var(--danger)] focus:text-[var(--danger)]"
                  >
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => navigate('/login')}>
                Sign in
              </Button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
