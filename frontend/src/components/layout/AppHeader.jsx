import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Calendar,
  Check,
  CheckCheck,
  Clock,
  LogOut,
  Monitor,
  Moon,
  Settings,
  Shield,
  Sun,
  Trash2,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { authApi, usersApi } from '@/api/endpoints';
import { connectUserSocket, disconnectUserSocket } from '@/services/userSocket';
import { clearUser } from '@/store/authSlice';
import { setThemePreference } from '@/store/themeSlice';
import { MeridianLogo } from '@/components/brand/MeridianLogo';
import { Button } from '@/components/ui/button';
import { UserAvatar } from '@/components/ui/UserAvatar';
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
    queryFn: () => usersApi.notifications(),
    enabled: Boolean(user),
    refetchInterval: 60000,
  });

  const notifications = notifData?.notifications || [];
  const unreadCount = notifData?.unreadCount ?? notifications.filter((n) => !n.readAt).length;

  useEffect(() => {
    if (!user) {
      disconnectUserSocket();
      return;
    }
    const s = connectUserSocket();
    const seenPushIds = new Set();
    const showBrowserNotification = ({ dedupeId, title, body, link }) => {
      const enabled = Boolean(
        user?.preferences?.notifications?.browserNotifications ||
          user?.preferences?.notifications?.desktopNotifications
      );
      if (!enabled || typeof Notification === 'undefined' || Notification.permission !== 'granted') {
        return;
      }
      if (dedupeId) {
        if (seenPushIds.has(dedupeId)) return;
        seenPushIds.add(dedupeId);
        try {
          const storeKey = `meridian_bpush_${dedupeId}`;
          if (sessionStorage.getItem(storeKey)) return;
          sessionStorage.setItem(storeKey, '1');
        } catch {
          // ignore
        }
      }
      try {
        const n = new Notification(title || 'Meridian Reminder', {
          body: body || '',
          tag: dedupeId || undefined,
        });
        n.onclick = () => {
          window.focus?.();
          n.close?.();
          if (link) navigate(link);
        };
      } catch {
        // ignore unsupported browser Notification errors
      }
    };

    const onNotification = ({ notification }) => {
      if (!notification) return;
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      queryClient.invalidateQueries({ queryKey: ['scheduled-upcoming'] });
      toast(notification.title, { description: notification.body });
      if (notification.type === 'meeting_reminder') {
        showBrowserNotification({
          dedupeId: notification.dedupeKey || notification._id,
          title: notification.title,
          body: notification.body,
          link: notification.link,
        });
      }
    };
    const onBrowserPush = (payload) => {
      if (!payload) return;
      showBrowserNotification({
        dedupeId: payload.reminderId,
        title: payload.title,
        body: payload.body,
        link: payload.link,
      });
    };
    const onDriveUpdated = () => {
      queryClient.invalidateQueries({ queryKey: ['google-drive-status'] });
      queryClient.invalidateQueries({ queryKey: ['google-drive-folders'] });
    };
    s.on('notification:new', onNotification);
    s.on('reminder:browser_push', onBrowserPush);
    s.on('integrations:google_drive_updated', onDriveUpdated);
    return () => {
      s.off('notification:new', onNotification);
      s.off('reminder:browser_push', onBrowserPush);
      s.off('integrations:google_drive_updated', onDriveUpdated);
    };
  }, [user, queryClient, navigate]);

  const handleLogout = async () => {
    disconnectUserSocket();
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

  const handleMarkAllRead = async () => {
    try {
      await usersApi.markAllNotificationsRead();
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      toast.success('All notifications marked as read');
    } catch {
      // ignore
    }
  };

  const handleDeleteNotification = async (e, id) => {
    e.stopPropagation();
    try {
      await usersApi.deleteNotification(id);
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    } catch {
      // ignore
    }
  };

  const timeStr = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dateStr = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

  const navLinkClass = (path) =>
    `px-2.5 lg:px-3 py-1.5 rounded-full text-sm font-medium whitespace-nowrap transition-colors ${
      location.pathname === path
        ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)]'
    }`;

  return (
    <header className="sticky top-0 z-30 h-16 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/92 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-2 px-3 sm:px-6">
        <div className="flex items-center gap-3 lg:gap-6 min-w-0">
          <Link to="/" className="focus-visible:outline-none">
            <MeridianLogo />
          </Link>

          {user && (
            <nav className="hidden lg:flex items-center gap-1" aria-label="Main navigation">
              <Link to="/" className={navLinkClass('/')}>
                Home
              </Link>
              <Link to="/schedule" className={navLinkClass('/schedule')}>
                Schedule
              </Link>
              <Link to="/history" className={navLinkClass('/history')}>
                History
              </Link>
              <Link to="/recordings" className={navLinkClass('/recordings')}>
                Recordings
              </Link>
              <Link to="/notifications" className={navLinkClass('/notifications')}>
                <span className="inline-flex items-center gap-1.5">
                  Notifications
                  {unreadCount > 0 && (
                    <span className="inline-flex min-w-[18px] h-[18px] items-center justify-center rounded-full bg-[var(--accent-primary)] px-1 text-[10px] font-semibold text-white">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </span>
              </Link>
              {(user.role === 'owner' ||
                (Array.isArray(user.permissions) && user.permissions.length > 0)) && (
                <Link to="/admin" className={navLinkClass('/admin')}>
                  Admin
                </Link>
              )}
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
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
                    <span className="font-medium text-sm">Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={handleMarkAllRead}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-primary)] hover:underline cursor-pointer"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-sm text-[var(--text-muted)]">
                        No notifications yet
                      </div>
                    ) : (
                      notifications.slice(0, 8).map((n) => (
                        <div
                          key={n._id}
                          onClick={() => handleMarkRead(n)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') handleMarkRead(n);
                          }}
                          className={`group flex items-start justify-between gap-2 w-full text-left px-4 py-3 hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer ${
                            !n.readAt ? 'bg-[var(--accent-soft)]/40' : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate">{n.title}</div>
                            <div className="text-xs text-[var(--text-secondary)] mt-0.5 line-clamp-2">
                              {n.body}
                            </div>
                          </div>
                          <button
                            type="button"
                            aria-label="Delete notification"
                            onClick={(e) => handleDeleteNotification(e, n._id)}
                            className="shrink-0 rounded p-1 text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-surface)] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="border-t border-[var(--border-subtle)] px-4 py-2 text-center">
                    <Link
                      to="/notifications"
                      className="text-xs font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      Open notification center
                    </Link>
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
                    className="rounded-full transition-transform hover:scale-105 cursor-pointer focus-visible:outline-2"
                  >
                    <UserAvatar
                      name={user.name}
                      avatarUrl={user.avatarUrl}
                      avatarColor={user.avatarColor}
                      size="md"
                    />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <div className="flex items-center gap-2.5 px-3 py-2">
                    <UserAvatar
                      name={user.name}
                      avatarUrl={user.avatarUrl}
                      avatarColor={user.avatarColor}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{user.name}</div>
                      <div className="text-xs text-[var(--text-muted)] truncate">{user.email}</div>
                    </div>
                  </div>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => navigate('/schedule')} className="lg:hidden">
                    <Calendar className="h-4 w-4" />
                    Schedule
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate('/history')} className="lg:hidden">
                    <Clock className="h-4 w-4" />
                    History
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate('/recordings')} className="lg:hidden">
                    <Video className="h-4 w-4" />
                    Recordings
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate('/notifications')} className="lg:hidden">
                    <Bell className="h-4 w-4" />
                    Notifications
                    {unreadCount > 0 && (
                      <span className="ml-auto text-xs font-semibold text-[var(--accent-primary)]">
                        {unreadCount}
                      </span>
                    )}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate('/settings')}>
                    <Settings className="h-4 w-4" />
                    Personal Settings
                  </DropdownMenuItem>
                  {(user.role === 'owner' ||
                    (Array.isArray(user.permissions) && user.permissions.length > 0)) && (
                    <DropdownMenuItem onClick={() => navigate('/admin')}>
                      <Shield className="h-4 w-4 text-[var(--accent-primary)]" />
                      Admin Panel
                    </DropdownMenuItem>
                  )}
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
