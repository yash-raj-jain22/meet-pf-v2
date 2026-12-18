import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, CalendarPlus, ChevronDown, ChevronUp, Copy, Layers, Plus, Trash2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { schedulingApi, templatesApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { AppHeader } from '@/components/layout/AppHeader';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge, Card } from '@/components/ui/surfaces';
import { formatMeetingLink } from '@/lib/utils';

const DEFAULT_TIMEZONES = [
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  'UTC',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Kolkata',
  'Asia/Tokyo',
].filter((v, idx, arr) => arr.indexOf(v) === idx);

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function defaultLocalDatetime() {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(0, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function SchedulePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const editId = searchParams.get('edit');
  const queryClient = useQueryClient();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startLocal, setStartLocal] = useState(defaultLocalDatetime);
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONES[0]);
  const [frequency, setFrequency] = useState('none');
  const [interval, setIntervalVal] = useState(1);
  const [daysOfWeek, setDaysOfWeek] = useState([]);
  const [inviteeText, setInviteeText] = useState('');
  const [reminderMinutesBefore, setReminderMinutesBefore] = useState(15);

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [accessPolicy, setAccessPolicy] = useState('open');
  const [waitingRoomEnabled, setWaitingRoomEnabled] = useState(false);
  const [joinBeforeHost, setJoinBeforeHost] = useState(true);
  const [muteOnEntry, setMuteOnEntry] = useState(false);
  const [defaultVideoOn, setDefaultVideoOn] = useState(true);
  const [screenShareMode, setScreenShareMode] = useState('everyone');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [newTemplateName, setNewTemplateName] = useState('');

  const { data: upcomingData } = useQuery({
    queryKey: ['scheduled-upcoming'],
    queryFn: schedulingApi.upcoming,
  });

  const { data: templatesData } = useQuery({
    queryKey: ['meeting-templates'],
    queryFn: templatesApi.list,
  });

  const upcoming = upcomingData?.meetings || [];
  const templates = templatesData?.templates || [];

  const applyTemplate = (tpl) => {
    if (!tpl?.settings) return;
    setSelectedTemplateId(tpl._id);
    setAccessPolicy(tpl.settings.accessPolicy || 'open');
    setWaitingRoomEnabled(Boolean(tpl.settings.waitingRoomEnabled));
    setJoinBeforeHost(tpl.settings.joinBeforeHost ?? true);
    setMuteOnEntry(Boolean(tpl.settings.muteOnEntry));
    setDefaultVideoOn(tpl.settings.defaultVideoOn ?? true);
    setScreenShareMode(tpl.settings.screenShareMode || 'everyone');
    toast.success(`Applied "${tpl.name}" template`);
  };

  useEffect(() => {
    const reuse = location.state?.reuseMeeting;
    if (!reuse || editId) return;
    setTitle(reuse.title ? `${reuse.title} (Follow-up)` : '');
    setDescription(reuse.description || '');
    setAccessPolicy(reuse.accessPolicy || 'open');
    setWaitingRoomEnabled(Boolean(reuse.waitingRoomEnabled));
    setJoinBeforeHost(reuse.joinBeforeHost ?? true);
    setMuteOnEntry(Boolean(reuse.audioPolicy?.muteOnEntry));
    setDefaultVideoOn(reuse.videoPolicy?.defaultVideoOn ?? true);
    setScreenShareMode(reuse.screenSharePolicy?.mode || 'everyone');
    setShowAdvanced(true);
  }, [location.state, editId]);

  useEffect(() => {
    if (!editId || !upcoming.length) return;
    const found = upcoming.find((m) => m._id === editId);
    if (!found) return;
    setTitle(found.title || '');
    setDescription(found.description || '');
    const d = new Date(found.startTime);
    const pad = (n) => String(n).padStart(2, '0');
    setStartLocal(
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
        d.getHours()
      )}:${pad(d.getMinutes())}`
    );
    setDurationMinutes(found.durationMinutes || 60);
    setTimezone(found.timezone || 'UTC');
    setFrequency(found.recurrence?.frequency || 'none');
    setIntervalVal(found.recurrence?.interval || 1);
    setDaysOfWeek(found.recurrence?.daysOfWeek || []);
    setInviteeText((found.invitees || []).map((i) => i.email).join(', '));
    setReminderMinutesBefore(found.reminderMinutesBefore ?? 15);
    setAccessPolicy(found.settings?.accessPolicy || 'open');
    setWaitingRoomEnabled(Boolean(found.settings?.waitingRoomEnabled));
    setJoinBeforeHost(found.settings?.joinBeforeHost ?? true);
    setMuteOnEntry(Boolean(found.settings?.muteOnEntry));
    setDefaultVideoOn(found.settings?.defaultVideoOn ?? true);
    setScreenShareMode(found.settings?.screenShareMode || 'everyone');
  }, [editId, upcoming]);

  const saveMutation = useMutation({
    mutationFn: (payload) =>
      editId ? schedulingApi.update(editId, payload) : schedulingApi.create(payload),
    onSuccess: () => {
      toast.success(editId ? 'Meeting updated' : 'Meeting scheduled & invitations queued');
      queryClient.invalidateQueries({ queryKey: ['scheduled-upcoming'] });
      if (editId) setSearchParams({});
      setTitle('');
      setDescription('');
      setInviteeText('');
      setPasscode('');
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const cancelMutation = useMutation({
    mutationFn: schedulingApi.cancel,
    onSuccess: () => {
      toast.success('Meeting cancelled');
      queryClient.invalidateQueries({ queryKey: ['scheduled-upcoming'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    const invitees = inviteeText
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.includes('@'))
      .map((email) => ({ email }));

    saveMutation.mutate({
      title: title.trim(),
      description: description.trim(),
      startTime: new Date(startLocal).toISOString(),
      durationMinutes: Number(durationMinutes),
      timezone,
      recurrence: {
        frequency,
        interval: Number(interval) || 1,
        daysOfWeek: frequency === 'weekly' || frequency === 'custom' ? daysOfWeek : [],
      },
      invitees,
      reminderMinutesBefore: Number(reminderMinutesBefore),
      settings: {
        ...(passcode ? { passcode } : {}),
        accessPolicy,
        waitingRoomEnabled,
        joinBeforeHost,
        muteOnEntry,
        defaultVideoOn,
        screenShareMode,
      },
    });
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)]">
      <AppHeader />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold">Schedule a meeting</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Set up one-time or recurring meetings, invite participants, and configure security defaults.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <Card className="lg:col-span-7 p-6">
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)]">
                  Meeting title
                </label>
                <Input
                  required
                  placeholder="Weekly Product Sync"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)]">
                  Description (optional)
                </label>
                <Textarea
                  placeholder="Agenda, notes, or context for invitees"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">
                    Date & time
                  </label>
                  <Input
                    type="datetime-local"
                    required
                    value={startLocal}
                    onChange={(e) => setStartLocal(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">
                    Duration (min)
                  </label>
                  <Input
                    type="number"
                    min={5}
                    max={1440}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">
                    Timezone
                  </label>
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"
                  >
                    {DEFAULT_TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">
                    Recurrence
                  </label>
                  <select
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value)}
                    className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"
                  >
                    <option value="none">Does not repeat</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                    <option value="custom">Custom interval</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">
                    Email reminder
                  </label>
                  <select
                    value={reminderMinutesBefore}
                    onChange={(e) => setReminderMinutesBefore(Number(e.target.value))}
                    className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"
                  >
                    <option value={0}>No reminder</option>
                    <option value={10}>10 minutes before</option>
                    <option value={15}>15 minutes before</option>
                    <option value={30}>30 minutes before</option>
                    <option value={60}>1 hour before</option>
                  </select>
                </div>
              </div>

              {(frequency === 'weekly' || frequency === 'custom') && (
                <div className="space-y-2 rounded-xl bg-[var(--bg-surface-subtle)] p-3">
                  <div className="flex items-center gap-3 text-xs">
                    <span>Every</span>
                    <Input
                      type="number"
                      min={1}
                      max={30}
                      value={interval}
                      onChange={(e) => setIntervalVal(Number(e.target.value))}
                      className="h-8 w-20 text-xs"
                    />
                    <span>{frequency === 'weekly' ? 'week(s)' : 'period(s)'}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAYS.map((day, idx) => {
                      const active = daysOfWeek.includes(idx);
                      return (
                        <button
                          key={day}
                          type="button"
                          onClick={() =>
                            setDaysOfWeek((prev) =>
                              active ? prev.filter((d) => d !== idx) : [...prev, idx]
                            )
                          }
                          className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
                            active
                              ? 'bg-[var(--accent-primary)] text-white'
                              : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {day}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)]">
                  Invitees (comma-separated emails)
                </label>
                <Input
                  placeholder="colleague@example.com, guest@example.com"
                  value={inviteeText}
                  onChange={(e) => setInviteeText(e.target.value)}
                />
              </div>

              {/* Meeting Templates Quick Picker */}
              {templates.length > 0 && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5">
                    <Layers className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                    Meeting template
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {templates.map((tpl) => (
                      <div key={tpl._id} className="inline-flex items-center">
                        <button
                          type="button"
                          onClick={() => applyTemplate(tpl)}
                          title={tpl.description}
                          className={`rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                            selectedTemplateId === tpl._id
                              ? 'bg-[var(--accent-primary)] text-white'
                              : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)]'
                          }`}
                        >
                          {tpl.name}
                        </button>
                        {!tpl.isDefault && (
                          <button
                            type="button"
                            aria-label={`Delete template ${tpl.name}`}
                            onClick={async () => {
                              try {
                                await templatesApi.remove(tpl._id);
                                if (selectedTemplateId === tpl._id) setSelectedTemplateId('');
                                queryClient.invalidateQueries({ queryKey: ['meeting-templates'] });
                                toast.success('Template deleted');
                              } catch (err) {
                                toast.error(getApiErrorMessage(err));
                              }
                            }}
                            className="ml-0.5 rounded-full p-1 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Collapsible Advanced Settings */}
              <div className="rounded-xl border border-[var(--border-subtle)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-3 text-sm font-medium bg-[var(--bg-surface-subtle)]/60 cursor-pointer"
                >
                  <span>Advanced meeting settings</span>
                  {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>

                {showAdvanced && (
                  <div className="p-4 space-y-3 text-sm">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="text-xs text-[var(--text-secondary)]">
                          Meeting passcode (optional)
                        </label>
                        <Input
                          type="password"
                          placeholder="Leave blank for none"
                          value={passcode}
                          onChange={(e) => setPasscode(e.target.value)}
                          className="h-9 text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs text-[var(--text-secondary)]">
                          Access policy
                        </label>
                        <select
                          value={accessPolicy}
                          onChange={(e) => setAccessPolicy(e.target.value)}
                          className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
                        >
                          <option value="open">Anyone with link or code</option>
                          <option value="authenticated_only">Signed-in users only</option>
                          <option value="invite_only">Invited guests only</option>
                        </select>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs text-[var(--text-secondary)]">
                        Screen sharing permission
                      </label>
                      <select
                        value={screenShareMode}
                        onChange={(e) => setScreenShareMode(e.target.value)}
                        className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
                      >
                        <option value="everyone">Everyone</option>
                        <option value="host_only">Host only</option>
                        <option value="approval_required">Require host approval</option>
                      </select>
                    </div>

                    <div className="flex items-center justify-between text-xs pt-1">
                      <span>Enable waiting room</span>
                      <Switch checked={waitingRoomEnabled} onCheckedChange={setWaitingRoomEnabled} />
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span>Allow participants to join before host</span>
                      <Switch checked={joinBeforeHost} onCheckedChange={setJoinBeforeHost} />
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span>Mute participants on entry</span>
                      <Switch checked={muteOnEntry} onCheckedChange={setMuteOnEntry} />
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span>Camera on by default</span>
                      <Switch checked={defaultVideoOn} onCheckedChange={setDefaultVideoOn} />
                    </div>

                    <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center gap-2">
                      <Input
                        value={newTemplateName}
                        onChange={(e) => setNewTemplateName(e.target.value)}
                        placeholder="Save settings as template name..."
                        className="h-8 flex-1 text-xs"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={!newTemplateName.trim()}
                        onClick={async () => {
                          try {
                            const res = await templatesApi.create({
                              name: newTemplateName.trim(),
                              settings: {
                                accessPolicy,
                                waitingRoomEnabled,
                                joinBeforeHost,
                                muteOnEntry,
                                defaultVideoOn,
                                screenShareMode,
                              },
                            });
                            setNewTemplateName('');
                            setSelectedTemplateId(res.template._id);
                            queryClient.invalidateQueries({ queryKey: ['meeting-templates'] });
                            toast.success('Template saved');
                          } catch (err) {
                            toast.error(getApiErrorMessage(err));
                          }
                        }}
                      >
                        Save template
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex gap-2.5 pt-2">
                <Button type="submit" size="lg" loading={saveMutation.isPending}>
                  <Plus className="h-4 w-4" />
                  {editId ? 'Save changes' : 'Schedule meeting'}
                </Button>
                {editId && (
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    onClick={() => setSearchParams({})}
                  >
                    Cancel edit
                  </Button>
                )}
              </div>
            </form>
          </Card>

          <div className="lg:col-span-5 space-y-3">
            <h2 className="text-base font-semibold">Upcoming scheduled meetings</h2>
            {upcoming.length === 0 ? (
              <Card className="p-8 text-center text-sm text-[var(--text-muted)]">
                <Calendar className="mx-auto mb-2 h-6 w-6 opacity-60" />
                No upcoming meetings scheduled.
              </Card>
            ) : (
              upcoming.map((m) => (
                <Card key={m._id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-sm">{m.title}</div>
                      <div className="text-xs text-[var(--text-secondary)]">
                        {new Date(m.startTime).toLocaleString([], {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}{' '}
                        · {m.durationMinutes} min
                      </div>
                    </div>
                    <Badge variant="accent" className="font-mono">
                      {m.meetingCode}
                    </Badge>
                  </div>

                  {m.invitees?.length > 0 && (
                    <div className="flex items-center gap-1 text-xs text-[var(--text-muted)]">
                      <Users className="h-3.5 w-3.5" />
                      {m.invitees.length} invitee(s)
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <Button size="sm" onClick={() => navigate(`/join/${m.meetingCode}`)}>
                      Join
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        await navigator.clipboard.writeText(formatMeetingLink(m.meetingCode));
                        toast.success('Link copied');
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await schedulingApi.downloadIcs(m._id, m.meetingCode);
                          toast.success('Calendar event downloaded (.ics)');
                        } catch (err) {
                          toast.error(getApiErrorMessage(err));
                        }
                      }}
                    >
                      <CalendarPlus className="h-3.5 w-3.5" />
                      .ics
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setSearchParams({ edit: m._id })}
                    >
                      Edit
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="ml-auto"
                      onClick={() => cancelMutation.mutate(m._id)}
                    >
                      <Trash2 className="h-4 w-4 text-[var(--danger)]" />
                    </Button>
                  </div>
                </Card>
              ))
            )}
          </div>
        </div>
      </main>

      <LegalFooter />
    </div>
  );
}
