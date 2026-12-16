import React, { useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
  ArrowRightLeft,
  BarChart3,
  CheckCircle2,
  Download,
  HelpCircle,
  LayoutGrid,
  Megaphone,
  Pause,
  Play,
  Plus,
  Send,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { breakoutsApi, pollsApi, qaApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { upsertPoll, upsertQuestion } from '@/store/meetingSlice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/surfaces';
import { WhiteboardCanvas } from './WhiteboardCanvas';

export function ActivitiesPanel({
  meetingCode,
  meeting,
  participants,
  self,
  isModerator,
  onSwitchLiveKitRoom,
}) {
  const dispatch = useDispatch();
  const { polls, questions, breakoutRooms, activeBreakoutRoom } = useSelector((s) => s.meeting);

  // Poll creation state
  const [creatingPoll, setCreatingPoll] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [pollType, setPollType] = useState('single');
  const [pollAnonymous, setPollAnonymous] = useState(false);
  const [pollResultsMode, setPollResultsMode] = useState('live');
  const [pollDuration, setPollDuration] = useState('');
  const [selectedVotes, setSelectedVotes] = useState({});

  // Q&A state
  const [questionInput, setQuestionInput] = useState('');
  const [qaFilter, setQaFilter] = useState('all');
  const [answerDrafts, setAnswerDrafts] = useState({});

  // Breakout Rooms state
  const [roomCount, setRoomCount] = useState(2);
  const [boDurationMin, setBoDurationMin] = useState('');
  const [boAllowSelf, setBoAllowSelf] = useState(false);
  const [boBroadcast, setBoBroadcast] = useState('');

  const handleCreatePoll = async (e) => {
    e.preventDefault();
    const cleaned = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (cleaned.length < 2) {
      toast.error('Provide at least two poll options');
      return;
    }
    try {
      const res = await pollsApi.create(meetingCode, {
        question: pollQuestion.trim(),
        type: pollType,
        options: cleaned,
        isAnonymous: pollAnonymous,
        showResultsMode: pollResultsMode,
        durationSec: pollDuration ? Number(pollDuration) : null,
      });
      dispatch(upsertPoll(res.poll));
      setCreatingPoll(false);
      setPollQuestion('');
      setPollOptions(['', '']);
      toast.success('Poll launched');
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const handleVote = async (pollId) => {
    const optionIds = selectedVotes[pollId] || [];
    if (!optionIds.length) {
      toast.error('Select an option first');
      return;
    }
    try {
      const res = await pollsApi.vote(meetingCode, pollId, optionIds);
      dispatch(upsertPoll(res.poll));
      toast.success('Vote submitted');
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const handleAskQuestion = async (e) => {
    e.preventDefault();
    if (!questionInput.trim()) return;
    try {
      const res = await qaApi.submit(meetingCode, questionInput.trim());
      dispatch(upsertQuestion(res.question));
      setQuestionInput('');
      toast.success(
        res.question.status === 'pending'
          ? 'Submitted for host approval'
          : 'Question posted'
      );
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const handleCreateBreakouts = async () => {
    const rooms = Array.from({ length: Math.max(1, Math.min(12, roomCount)) }, (_, i) => ({
      name: `Room ${i + 1}`,
    }));
    try {
      await breakoutsApi.create(meetingCode, {
        rooms,
        durationSec: boDurationMin ? Number(boDurationMin) * 60 : null,
        allowSelfSelect: boAllowSelf,
        autoAssignRemaining: true,
      });
      toast.success(`Created ${rooms.length} breakout rooms`);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const filteredQuestions = questions.filter((q) => {
    if (qaFilter === 'unanswered') return q.status === 'approved';
    if (qaFilter === 'answered') return q.status === 'answered';
    if (qaFilter === 'pending') return q.status === 'pending';
    return true;
  });

  const canEditWhiteboard =
    isModerator || Boolean(meeting?.activitiesPolicy?.whiteboardAllowParticipants);

  return (
    <Tabs defaultValue="polls" className="flex h-full flex-col">
      <TabsList className="grid w-full grid-cols-4">
        <TabsTrigger value="polls" className="px-1.5 text-[11px]">
          Polls
        </TabsTrigger>
        <TabsTrigger value="qa" className="px-1.5 text-[11px]">
          Q&A
        </TabsTrigger>
        <TabsTrigger value="whiteboard" className="px-1.5 text-[11px]">
          Board
        </TabsTrigger>
        <TabsTrigger value="breakouts" className="px-1.5 text-[11px]">
          Breakouts
        </TabsTrigger>
      </TabsList>

      {/* POLLS */}
      <TabsContent value="polls" className="flex-1 overflow-y-auto space-y-3 pr-1">
        {isModerator && (
          <Button
            size="sm"
            variant={creatingPoll ? 'secondary' : 'default'}
            className="w-full"
            onClick={() => setCreatingPoll((v) => !v)}
          >
            <Plus className="h-3.5 w-3.5" />
            {creatingPoll ? 'Cancel poll' : 'Create a poll'}
          </Button>
        )}

        {creatingPoll && (
          <form
            onSubmit={handleCreatePoll}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-2.5"
          >
            <Input
              required
              placeholder="Ask a question..."
              value={pollQuestion}
              onChange={(e) => setPollQuestion(e.target.value)}
              className="h-9 text-xs"
            />
            {pollOptions.map((opt, idx) => (
              <div key={idx} className="flex gap-1.5">
                <Input
                  placeholder={`Option ${idx + 1}`}
                  value={opt}
                  onChange={(e) => {
                    const copy = [...pollOptions];
                    copy[idx] = e.target.value;
                    setPollOptions(copy);
                  }}
                  className="h-8 text-xs"
                />
                {pollOptions.length > 2 && (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    onClick={() =>
                      setPollOptions((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            ))}
            {pollOptions.length < 8 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-xs h-7"
                onClick={() => setPollOptions((p) => [...p, ''])}
              >
                + Add option
              </Button>
            )}

            <div className="grid grid-cols-2 gap-2 text-xs">
              <select
                value={pollType}
                onChange={(e) => setPollType(e.target.value)}
                className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2"
              >
                <option value="single">Single choice</option>
                <option value="multiple">Multiple choice</option>
              </select>
              <select
                value={pollResultsMode}
                onChange={(e) => setPollResultsMode(e.target.value)}
                className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2"
              >
                <option value="live">Live results</option>
                <option value="after_close">After close</option>
              </select>
            </div>

            <div className="flex items-center justify-between text-xs">
              <span>Anonymous voting</span>
              <Switch checked={pollAnonymous} onCheckedChange={setPollAnonymous} />
            </div>

            <Input
              type="number"
              min={10}
              placeholder="Optional duration (seconds)"
              value={pollDuration}
              onChange={(e) => setPollDuration(e.target.value)}
              className="h-8 text-xs"
            />

            <Button type="submit" size="sm" className="w-full">
              Launch poll
            </Button>
          </form>
        )}

        {polls.length === 0 ? (
          <div className="py-10 text-center text-xs text-[var(--text-muted)]">
            <BarChart3 className="mx-auto mb-2 h-6 w-6 opacity-60" />
            No polls yet
          </div>
        ) : (
          polls.map((poll) => {
            const hasVoted = (poll.mySelectedOptionIds || []).length > 0;
            const currentSel = hasVoted
              ? poll.mySelectedOptionIds
              : selectedVotes[poll._id] || [];

            return (
              <div
                key={poll._id}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-sm font-semibold">{poll.question}</div>
                  <Badge
                    variant={
                      poll.status === 'live'
                        ? 'success'
                        : poll.status === 'paused'
                          ? 'warning'
                          : 'default'
                    }
                  >
                    {poll.status}
                  </Badge>
                </div>

                <div className="space-y-1.5">
                  {poll.options.map((opt) => {
                    const checked = currentSel.includes(opt.id);
                    const pct =
                      opt.votesCount !== null && poll.totalVotes > 0
                        ? Math.round((opt.votesCount / poll.totalVotes) * 100)
                        : null;

                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={hasVoted || poll.status !== 'live'}
                        onClick={() => {
                          setSelectedVotes((prev) => {
                            const list = prev[poll._id] || [];
                            if (poll.type === 'single') return { ...prev, [poll._id]: [opt.id] };
                            const exists = list.includes(opt.id);
                            return {
                              ...prev,
                              [poll._id]: exists
                                ? list.filter((x) => x !== opt.id)
                                : [...list, opt.id],
                            };
                          });
                        }}
                        className={`relative w-full overflow-hidden rounded-lg border px-3 py-2 text-left text-xs transition-colors cursor-pointer disabled:cursor-default ${
                          checked
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                        }`}
                      >
                        {pct !== null && (
                          <div
                            className="absolute inset-y-0 left-0 bg-[var(--accent-primary)]/15 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        )}
                        <div className="relative flex items-center justify-between gap-2">
                          <span className="font-medium">{opt.label}</span>
                          {pct !== null && (
                            <span className="text-[11px] font-mono text-[var(--text-secondary)]">
                              {opt.votesCount} ({pct}%)
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                  <span>
                    {poll.totalVotes} vote(s) · {poll.isAnonymous ? 'Anonymous' : 'Named'}
                  </span>
                  {!hasVoted && poll.status === 'live' && (
                    <Button size="sm" className="h-7 text-xs" onClick={() => handleVote(poll._id)}>
                      Vote
                    </Button>
                  )}
                </div>

                {isModerator && (
                  <div className="flex flex-wrap gap-1.5 border-t border-[var(--border-subtle)] pt-2">
                    {poll.status === 'live' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-7 text-[11px]"
                        onClick={() => pollsApi.updateStatus(meetingCode, poll._id, 'paused')}
                      >
                        <Pause className="h-3 w-3" />
                        Pause
                      </Button>
                    )}
                    {poll.status === 'paused' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-7 text-[11px]"
                        onClick={() => pollsApi.updateStatus(meetingCode, poll._id, 'live')}
                      >
                        <Play className="h-3 w-3" />
                        Resume
                      </Button>
                    )}
                    {poll.status !== 'closed' && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px]"
                        onClick={() => pollsApi.updateStatus(meetingCode, poll._id, 'closed')}
                      >
                        End poll
                      </Button>
                    )}
                    <a
                      href={pollsApi.exportCsvUrl(meetingCode, poll._id)}
                      target="_blank"
                      rel="noreferrer"
                      className="ml-auto inline-flex items-center gap-1 text-[11px] text-[var(--accent-primary)] hover:underline"
                    >
                      <Download className="h-3 w-3" />
                      CSV
                    </a>
                  </div>
                )}
              </div>
            );
          })
        )}
      </TabsContent>

      {/* Q&A */}
      <TabsContent value="qa" className="flex-1 flex flex-col overflow-hidden gap-2.5">
        <form onSubmit={handleAskQuestion} className="flex gap-1.5">
          <Input
            value={questionInput}
            onChange={(e) => setQuestionInput(e.target.value)}
            placeholder="Ask a question..."
            className="h-9 text-xs"
          />
          <Button type="submit" size="icon-sm">
            <Send className="h-4 w-4" />
          </Button>
        </form>

        <div className="flex gap-1 text-[11px]">
          {['all', 'unanswered', 'answered', ...(isModerator ? ['pending'] : [])].map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setQaFilter(f)}
              className={`rounded-full px-2.5 py-1 capitalize cursor-pointer ${
                qaFilter === f
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] font-medium'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)]'
              }`}
            >
              {f}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
          {filteredQuestions.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              <HelpCircle className="mx-auto mb-2 h-6 w-6 opacity-60" />
              No questions yet
            </div>
          ) : (
            filteredQuestions.map((q) => {
              const upvoted = (q.upvoterIdentities || []).includes(self?.participantIdentity);
              return (
                <div
                  key={q._id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs">
                      <span className="font-semibold">{q.authorName}</span>
                      {q.status === 'pending' && (
                        <Badge variant="warning" className="ml-2">
                          Pending
                        </Badge>
                      )}
                      {q.status === 'answered' && (
                        <Badge variant="success" className="ml-2">
                          Answered
                        </Badge>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => qaApi.upvote(meetingCode, q._id)}
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs cursor-pointer ${
                        upvoted
                          ? 'bg-[var(--accent-primary)] text-white'
                          : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <ThumbsUp className="h-3 w-3" />
                      {q.upvoteCount}
                    </button>
                  </div>

                  <p className="text-sm">{q.text}</p>

                  {q.answerText && (
                    <div className="rounded-lg bg-[var(--success-soft)] p-2 text-xs">
                      <strong>{q.answeredByName || 'Host'}:</strong> {q.answerText}
                    </div>
                  )}

                  {isModerator && (
                    <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2">
                      {q.status === 'pending' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-7 text-[11px] mr-1.5"
                          onClick={() =>
                            qaApi.moderate(meetingCode, q._id, { status: 'approved' })
                          }
                        >
                          Approve
                        </Button>
                      )}
                      <div className="flex gap-1.5">
                        <Input
                          placeholder="Write reply & mark answered..."
                          value={answerDrafts[q._id] || ''}
                          onChange={(e) =>
                            setAnswerDrafts((d) => ({ ...d, [q._id]: e.target.value }))
                          }
                          className="h-7 text-xs flex-1"
                        />
                        <Button
                          size="sm"
                          className="h-7 text-xs"
                          onClick={async () => {
                            await qaApi.moderate(meetingCode, q._id, {
                              status: 'answered',
                              answerText: answerDrafts[q._id] || '',
                            });
                            setAnswerDrafts((d) => ({ ...d, [q._id]: '' }));
                          }}
                        >
                          <CheckCircle2 className="h-3 w-3" />
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          className="h-7 w-7"
                          onClick={() => qaApi.remove(meetingCode, q._id)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </TabsContent>

      {/* WHITEBOARD */}
      <TabsContent value="whiteboard" className="flex-1 overflow-y-auto">
        {!meeting?.activitiesPolicy?.whiteboardEnabled && !isModerator ? (
          <div className="py-10 text-center text-xs text-[var(--text-muted)]">
            Whiteboard is currently disabled by the host.
          </div>
        ) : (
          <WhiteboardCanvas
            meetingCode={meetingCode}
            isModerator={isModerator}
            canEdit={canEditWhiteboard}
          />
        )}
      </TabsContent>

      {/* BREAKOUT ROOMS */}
      <TabsContent value="breakouts" className="flex-1 overflow-y-auto space-y-3 pr-1">
        {activeBreakoutRoom && (
          <div className="rounded-xl border border-[var(--accent-primary)]/40 bg-[var(--accent-soft)] p-3 flex items-center justify-between gap-2">
            <div className="text-xs">
              <div className="font-semibold text-[var(--accent-primary)]">
                In {activeBreakoutRoom.name}
              </div>
              <div className="text-[var(--text-secondary)]">Media connected to breakout room</div>
            </div>
            <Button
              size="sm"
              variant="secondary"
              className="h-7 text-xs"
              onClick={() => onSwitchLiveKitRoom(null)}
            >
              Return to main
            </Button>
          </div>
        )}

        {isModerator && breakoutRooms.length === 0 && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-3">
            <div className="text-xs font-semibold flex items-center gap-1.5">
              <LayoutGrid className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Create breakout rooms
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--text-secondary)]">Rooms</label>
                <Input
                  type="number"
                  min={1}
                  max={12}
                  value={roomCount}
                  onChange={(e) => setRoomCount(Number(e.target.value))}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--text-secondary)]">Timer (min)</label>
                <Input
                  type="number"
                  min={1}
                  placeholder="Optional"
                  value={boDurationMin}
                  onChange={(e) => setBoDurationMin(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span>Allow participants to choose room</span>
              <Switch checked={boAllowSelf} onCheckedChange={setBoAllowSelf} />
            </div>
            <Button size="sm" className="w-full" onClick={handleCreateBreakouts}>
              Open breakout rooms
            </Button>
          </div>
        )}

        {isModerator && breakoutRooms.length > 0 && (
          <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
            <div className="flex gap-1.5">
              <Input
                placeholder="Broadcast to all rooms..."
                value={boBroadcast}
                onChange={(e) => setBoBroadcast(e.target.value)}
                className="h-8 text-xs"
              />
              <Button
                size="sm"
                className="h-8"
                onClick={async () => {
                  if (!boBroadcast.trim()) return;
                  await breakoutsApi.broadcast(meetingCode, boBroadcast.trim());
                  setBoBroadcast('');
                  toast.success('Announcement sent to all breakout rooms');
                }}
              >
                <Megaphone className="h-3.5 w-3.5" />
              </Button>
            </div>
            <Button
              size="sm"
              variant="destructive"
              className="w-full h-8 text-xs"
              onClick={async () => {
                await breakoutsApi.closeAll(meetingCode);
                toast.success('Closed all breakout rooms');
              }}
            >
              Close all rooms & return everyone
            </Button>
          </div>
        )}

        {breakoutRooms.length === 0 ? (
          !isModerator && (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              No breakout rooms are open right now.
            </div>
          )
        ) : (
          breakoutRooms.map((room) => {
            const members = participants.filter((p) =>
              room.assignedIdentities.includes(p.participantIdentity)
            );
            const isAssigned = room.assignedIdentities.includes(self?.participantIdentity);
            const canJoin = isAssigned || room.allowSelfSelect || isModerator;
            const inThisRoom = activeBreakoutRoom?._id === room._id;

            return (
              <div
                key={room._id}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-semibold">{room.name}</div>
                  {canJoin && !inThisRoom && (
                    <Button
                      size="sm"
                      className="h-7 text-xs"
                      onClick={async () => {
                        if (room.allowSelfSelect && !isAssigned) {
                          await breakoutsApi.joinSelf(meetingCode, room._id);
                        }
                        await onSwitchLiveKitRoom(room);
                      }}
                    >
                      <ArrowRightLeft className="h-3 w-3" />
                      Join
                    </Button>
                  )}
                </div>

                <div className="flex flex-wrap gap-1">
                  {members.length === 0 ? (
                    <span className="text-[11px] text-[var(--text-muted)]">Empty</span>
                  ) : (
                    members.map((m) => (
                      <Badge key={m.participantIdentity} variant="default">
                        {m.displayName}
                      </Badge>
                    ))
                  )}
                </div>

                {isModerator && (
                  <select
                    value=""
                    onChange={async (e) => {
                      if (!e.target.value) return;
                      await breakoutsApi.assign(meetingCode, e.target.value, room._id);
                    }}
                    className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
                  >
                    <option value="">Assign / move participant here...</option>
                    {participants.map((p) => (
                      <option key={p.participantIdentity} value={p.participantIdentity}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            );
          })
        )}
      </TabsContent>
    </Tabs>
  );
}
