import { createSlice } from '@reduxjs/toolkit';

const initialState = {
  meeting: null,
  self: null,
  isModerator: false,
  participants: [],
  waitingRoom: [],
  messages: [],
  polls: [],
  questions: [],
  breakoutRooms: [],
  whiteboard: { version: 0, elements: [] },
  recordings: [],
  transcriptSegments: [],
  reactions: [],
  liveCaptions: [], // transient captions shown in caption bar
  activePanel: null, // null | 'people' | 'chat' | 'activities' | 'host' | 'info'
  unreadChatCount: 0,
  layout: 'auto', // 'auto' | 'gallery' | 'speaker'
  pinnedIdentity: null,
  activeSpeakerIdentity: null,
  socketConnected: false,
  breakoutBroadcast: null,
  activeBreakoutRoom: null,
  hostReconnecting: null,
  departedVersions: {},
};

const meetingSlice = createSlice({
  name: 'meeting',
  initialState,
  reducers: {
    resetMeetingState() {
      return initialState;
    },
    hydrateMeetingState(state, action) {
      const s = action.payload;
      state.meeting = s.meeting || null;
      state.self = s.self || null;
      state.isModerator = Boolean(s.isModerator);
      const seenParticipants = new Set();
      state.departedVersions = {};
      state.participants = (s.participants || []).filter((p) => {
        if (!p?.participantIdentity || seenParticipants.has(p.participantIdentity)) return false;
        if (p.status && p.status !== 'admitted') return false;
        if (p.presenceState === 'left') return false;
        seenParticipants.add(p.participantIdentity);
        return true;
      });
      state.waitingRoom = s.waitingRoom || [];
      const unsentLocal = state.messages.filter(
        (m) => m.deliveryStatus === 'failed' || m.deliveryStatus === 'sending'
      );
      const merged = (s.messages || []).map((m) => ({ ...m, deliveryStatus: 'sent' }));
      for (const localMsg of unsentLocal) {
        if (!merged.some((m) => m.clientMessageId === localMsg.clientMessageId)) {
          merged.push(localMsg);
        }
      }
      state.messages = merged.sort(
        (a, b) => (a.seq || Number.MAX_SAFE_INTEGER) - (b.seq || Number.MAX_SAFE_INTEGER)
      );
      const myId = s.self?.participantIdentity;
      if (state.activePanel === 'chat') {
        state.unreadChatCount = 0;
      } else if (myId) {
        state.unreadChatCount = state.messages.filter(
          (m) =>
            m._id &&
            m.senderIdentity !== myId &&
            !(m.readBy || []).some((r) => r.participantIdentity === myId)
        ).length;
      }
      state.polls = s.polls || [];
      state.questions = s.questions || [];
      state.breakoutRooms = s.breakoutRooms || [];
      state.whiteboard = s.whiteboard || { version: 0, elements: [] };
      state.recordings = s.recordings || [];
      state.transcriptSegments = s.transcriptSegments || [];
    },
    mergeChatHistory(state, action) {
      const incoming = action.payload || [];
      for (const msg of incoming) {
        const idx = state.messages.findIndex(
          (m) =>
            (msg.clientMessageId && m.clientMessageId === msg.clientMessageId) ||
            (msg._id && m._id === msg._id)
        );
        if (idx === -1) {
          state.messages.push({ ...msg, deliveryStatus: 'sent' });
        } else {
          state.messages[idx] = { ...msg, deliveryStatus: 'sent' };
        }
      }
      state.messages.sort((a, b) => (a.seq || Number.MAX_SAFE_INTEGER) - (b.seq || Number.MAX_SAFE_INTEGER));
    },
    setSocketConnected(state, action) {
      state.socketConnected = Boolean(action.payload);
    },
    setMeetingMetadata(state, action) {
      state.meeting = action.payload;
    },
    setParticipantsList(state, action) {
      const seen = new Set();
      state.participants = (action.payload || []).filter((p) => {
        if (!p?.participantIdentity || seen.has(p.participantIdentity)) return false;
        if (p.status && p.status !== 'admitted') return false;
        if (p.presenceState === 'left') return false;
        seen.add(p.participantIdentity);
        return true;
      });
      if (state.self) {
        const updatedSelf = state.participants.find(
          (p) => p.participantIdentity === state.self.participantIdentity
        );
        if (updatedSelf) {
          state.self = updatedSelf;
          state.isModerator = updatedSelf.role === 'host' || updatedSelf.role === 'cohost';
        }
      }
    },
    upsertParticipant(state, action) {
      const p = action.payload;
      if (!p?.participantIdentity) return;

      const isDeparted =
        (p.status && p.status !== 'admitted') || p.presenceState === 'left';
      if (isDeparted) {
        state.participants = state.participants.filter(
          (x) => x.participantIdentity !== p.participantIdentity
        );
        state.departedVersions[p.participantIdentity] = Math.max(
          state.departedVersions[p.participantIdentity] || 0,
          Number(p.presenceVersion || 0)
        );
        if (state.pinnedIdentity === p.participantIdentity) state.pinnedIdentity = null;
        return;
      }

      const departedVer = state.departedVersions[p.participantIdentity];
      const incomingVer = Number(p.presenceVersion || 0);
      if (departedVer !== undefined && incomingVer <= departedVer) {
        return;
      }
      if (departedVer !== undefined && incomingVer > departedVer) {
        delete state.departedVersions[p.participantIdentity];
      }

      const idx = state.participants.findIndex(
        (x) => x.participantIdentity === p.participantIdentity
      );
      if (idx === -1) state.participants.push(p);
      else state.participants[idx] = p;

      if (state.self?.participantIdentity === p.participantIdentity) {
        state.self = p;
        state.isModerator = p.role === 'host' || p.role === 'cohost';
      }
    },
    removeParticipantById(state, action) {
      const payload = action.payload;
      const identity = typeof payload === 'string' ? payload : payload?.participantIdentity;
      if (!identity) return;
      const ver = typeof payload === 'object' ? Number(payload?.presenceVersion || 0) : 0;
      const existing = state.participants.find((p) => p.participantIdentity === identity);
      state.departedVersions[identity] = Math.max(
        state.departedVersions[identity] || 0,
        ver,
        Number(existing?.presenceVersion || 0)
      );
      state.participants = state.participants.filter((p) => p.participantIdentity !== identity);
      if (state.pinnedIdentity === identity) state.pinnedIdentity = null;
    },
    setWaitingRoom(state, action) {
      state.waitingRoom = action.payload;
    },
    addWaitingParticipant(state, action) {
      const p = action.payload;
      if (!state.waitingRoom.some((w) => w.participantIdentity === p.participantIdentity)) {
        state.waitingRoom.push(p);
      }
    },
    addOptimisticMessage(state, action) {
      const msg = action.payload;
      if (!state.messages.some((m) => m.clientMessageId === msg.clientMessageId)) {
        state.messages.push(msg);
      }
    },
    markMessageFailed(state, action) {
      const clientMessageId = action.payload;
      const msg = state.messages.find((m) => m.clientMessageId === clientMessageId);
      if (msg) msg.deliveryStatus = 'failed';
    },
    upsertServerMessage(state, action) {
      const msg = action.payload;
      if (!msg) return;
      const idx = state.messages.findIndex(
        (m) =>
          (msg.clientMessageId && m.clientMessageId === msg.clientMessageId) ||
          (msg._id && m._id === msg._id)
      );
      const myId = state.self?.participantIdentity;
      const alreadyRead = Boolean(
        myId && (msg.readBy || []).some((r) => r.participantIdentity === myId)
      );
      if (idx === -1) {
        state.messages.push({ ...msg, deliveryStatus: 'sent' });
        if (state.activePanel !== 'chat' && msg.senderIdentity !== myId && !alreadyRead) {
          state.unreadChatCount += 1;
        }
      } else {
        state.messages[idx] = { ...msg, deliveryStatus: 'sent' };
      }
      state.messages.sort((a, b) => (a.seq || Number.MAX_SAFE_INTEGER) - (b.seq || Number.MAX_SAFE_INTEGER));
    },
    applyChatReceiptUpdate(state, action) {
      const { type, messageIds = [], receipt } = action.payload || {};
      if (!receipt?.participantIdentity || !Array.isArray(messageIds) || messageIds.length === 0) return;
      const idSet = new Set(messageIds.map(String));
      const field = type === 'delivered' ? 'deliveredTo' : 'readBy';
      for (const m of state.messages) {
        if (!m._id || !idSet.has(String(m._id))) continue;
        m[field] = m[field] || [];
        if (!m[field].some((r) => r.participantIdentity === receipt.participantIdentity)) {
          m[field].push(receipt);
        }
      }
      if (type === 'read' && receipt.participantIdentity === state.self?.participantIdentity) {
        const myId = state.self.participantIdentity;
        state.unreadChatCount = state.messages.filter(
          (m) =>
            m._id &&
            m.senderIdentity !== myId &&
            !(m.readBy || []).some((r) => r.participantIdentity === myId)
        ).length;
      }
    },
    clearUnreadChat(state) {
      state.unreadChatCount = 0;
    },
    upsertPoll(state, action) {
      const poll = action.payload;
      const idx = state.polls.findIndex((p) => p._id === poll._id);
      if (idx === -1) state.polls.unshift(poll);
      else {
        const prevMine = state.polls[idx].mySelectedOptionIds;
        state.polls[idx] = {
          ...poll,
          mySelectedOptionIds: poll.mySelectedOptionIds?.length ? poll.mySelectedOptionIds : prevMine || [],
        };
      }
    },
    upsertQuestion(state, action) {
      const q = action.payload;
      const idx = state.questions.findIndex((x) => x._id === q._id);
      if (idx === -1) state.questions.push(q);
      else state.questions[idx] = q;
      state.questions.sort((a, b) => (b.upvoteCount || 0) - (a.upvoteCount || 0));
    },
    removeQuestionById(state, action) {
      state.questions = state.questions.filter((q) => q._id !== action.payload);
    },
    applyWhiteboardOp(state, action) {
      const payload = action.payload;
      if (payload.op === 'add' && payload.element) {
        if (!state.whiteboard.elements.some((e) => e.id === payload.element.id)) {
          state.whiteboard.elements.push(payload.element);
        }
      } else if (payload.op === 'remove') {
        state.whiteboard.elements = state.whiteboard.elements.filter(
          (e) => e.id !== payload.elementId
        );
      } else if (payload.op === 'clear') {
        state.whiteboard.elements = [];
      }
      if (payload.version !== undefined) state.whiteboard.version = payload.version;
    },
    setBreakoutRooms(state, action) {
      state.breakoutRooms = action.payload;
    },
    setActiveBreakoutRoom(state, action) {
      state.activeBreakoutRoom = action.payload;
    },
    setBreakoutBroadcast(state, action) {
      state.breakoutBroadcast = action.payload;
    },
    pushReaction(state, action) {
      state.reactions.push(action.payload);
      if (state.reactions.length > 24) {
        state.reactions.shift();
      }
    },
    removeReaction(state, action) {
      state.reactions = state.reactions.filter((r) => r.id !== action.payload);
    },
    pushCaptionSegment(state, action) {
      const seg = action.payload;
      if (!seg?.id || !seg?.text) return;

      const idx = state.liveCaptions.findIndex((c) => c.id === seg.id);
      if (idx === -1) {
        state.liveCaptions.push(seg);
      } else {
        const existing = state.liveCaptions[idx];
        // Prevent older non-final updates from overwriting newer/finalized text
        if (existing.isFinal && !seg.isFinal) return;
        if ((seg.timestampMs || 0) < (existing.timestampMs || 0) && existing.isFinal === seg.isFinal) return;
        state.liveCaptions[idx] = seg;
      }
      state.liveCaptions.sort((a, b) => (a.timestampMs || 0) - (b.timestampMs || 0));
      if (state.liveCaptions.length > 4) {
        state.liveCaptions = state.liveCaptions.slice(-4);
      }

      if (seg.isFinal) {
        const tIdx = state.transcriptSegments.findIndex((t) => t.id === seg.id);
        if (tIdx === -1) {
          state.transcriptSegments.push(seg);
        } else {
          state.transcriptSegments[tIdx] = seg;
        }
      }
    },
    updateRecordingStatus(state, action) {
      const { recordingState, recording } = action.payload;
      if (state.meeting) state.meeting.recordingState = recordingState;
      if (recording) {
        const idx = state.recordings.findIndex((r) => r._id === recording._id);
        if (idx === -1) state.recordings.unshift(recording);
        else state.recordings[idx] = recording;
      }
    },
    setActivePanel(state, action) {
      const next = state.activePanel === action.payload ? null : action.payload;
      state.activePanel = next;
      if (next === 'chat') {
        state.unreadChatCount = 0;
      }
    },
    setLayout(state, action) {
      state.layout = action.payload;
    },
    setPinnedIdentity(state, action) {
      state.pinnedIdentity = state.pinnedIdentity === action.payload ? null : action.payload;
    },
    setActiveSpeakerIdentity(state, action) {
      state.activeSpeakerIdentity = action.payload;
    },
    setHostReconnecting(state, action) {
      state.hostReconnecting = action.payload;
    },
    removeChatMessage(state, action) {
      const targetId = String(action.payload || '');
      state.messages = state.messages.filter((m) => String(m._id) !== targetId);
    },
  },
});

export const {
  resetMeetingState,
  hydrateMeetingState,
  mergeChatHistory,
  setSocketConnected,
  setMeetingMetadata,
  setParticipantsList,
  upsertParticipant,
  removeParticipantById,
  removeChatMessage,
  setWaitingRoom,
  addWaitingParticipant,
  addOptimisticMessage,
  markMessageFailed,
  upsertServerMessage,
  applyChatReceiptUpdate,
  clearUnreadChat,
  upsertPoll,
  upsertQuestion,
  removeQuestionById,
  applyWhiteboardOp,
  setBreakoutRooms,
  setActiveBreakoutRoom,
  setBreakoutBroadcast,
  pushReaction,
  removeReaction,
  pushCaptionSegment,
  updateRecordingStatus,
  setActivePanel,
  setLayout,
  setPinnedIdentity,
  setActiveSpeakerIdentity,
  setHostReconnecting,
} = meetingSlice.actions;

export default meetingSlice.reducer;
