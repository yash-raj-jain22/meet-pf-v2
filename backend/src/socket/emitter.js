let ioInstance = null;

export function setSocketIO(io) {
  ioInstance = io;
}

export function getSocketIO() {
  return ioInstance;
}

export function meetingRoomChannel(meetingCode) {
  return `meeting:${meetingCode}`;
}

export function waitingRoomChannel(meetingCode) {
  return `waiting:${meetingCode}`;
}

export function moderatorChannel(meetingCode) {
  return `moderators:${meetingCode}`;
}

export function participantChannel(meetingCode, participantIdentity) {
  return `participant:${meetingCode}:${participantIdentity}`;
}

export function userChannel(userId) {
  return `user:${String(userId)}`;
}

export function ownerRadarChannel() {
  return 'owner:ghost_radar';
}

export function emitToOwnerRadar(event, payload) {
  if (!ioInstance) return;
  ioInstance.to(ownerRadarChannel()).emit(event, payload);
}

export function emitToMeeting(meetingCode, event, payload) {
  if (!ioInstance) return;
  ioInstance.to(meetingRoomChannel(meetingCode)).emit(event, payload);
}

export function emitToWaitingRoom(meetingCode, event, payload) {
  if (!ioInstance) return;
  ioInstance.to(waitingRoomChannel(meetingCode)).emit(event, payload);
}

export function emitToModerators(meetingCode, event, payload) {
  if (!ioInstance) return;
  ioInstance.to(moderatorChannel(meetingCode)).emit(event, payload);
}

export function emitToParticipant(meetingCode, participantIdentity, event, payload) {
  if (!ioInstance) return;
  ioInstance.to(participantChannel(meetingCode, participantIdentity)).emit(event, payload);
}

export function emitToUser(userId, event, payload) {
  if (!ioInstance || !userId) return;
  ioInstance.to(userChannel(userId)).emit(event, payload);
}

export function hasConnectedUserSockets(userId) {
  if (!ioInstance || !userId) return false;
  const room = ioInstance.sockets?.adapter?.rooms?.get(userChannel(userId));
  return Boolean(room && room.size > 0);
}

export async function syncModeratorChannelMembership(
  meetingCode,
  { addIdentity = '', removeIdentity = '' } = {}
) {
  if (!ioInstance || !meetingCode) return;
  try {
    const sockets = await ioInstance.in(meetingRoomChannel(meetingCode)).fetchSockets();
    const modRoom = moderatorChannel(meetingCode);
    for (const sock of sockets) {
      const id = sock?.data?.participantIdentity;
      if (addIdentity && id === addIdentity) {
        sock.join(modRoom);
      } else if (removeIdentity && id === removeIdentity) {
        sock.leave(modRoom);
      }
    }
  } catch {
    // Non-fatal in single/disconnected adapter contexts
  }
}
