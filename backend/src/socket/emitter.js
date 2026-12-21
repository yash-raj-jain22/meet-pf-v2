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
