import {
  AccessToken,
  EgressClient,
  EncodedFileOutput,
  EncodedFileType,
  RoomServiceClient,
  S3Upload,
  TrackSource,
  WebhookReceiver,
} from 'livekit-server-sdk';
import { env, isEgressS3Configured, isLiveKitConfigured } from '../config/env.js';
import { logger } from '../config/logger.js';
import { ApiError } from '../utils/ApiError.js';

function getHttpHost() {
  return env.livekit.url.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
}

let roomClient = null;
let egressClient = null;
let webhookReceiver = null;
let livekitTestHandlers = null;

/**
 * Optional test overrides for deterministic Egress / RoomService integration tests.
 */
export function setLiveKitTestHandlers(handlers = null) {
  livekitTestHandlers = handlers;
}

function getRoomClient() {
  if (!isLiveKitConfigured()) return null;
  if (!roomClient) {
    roomClient = new RoomServiceClient(getHttpHost(), env.livekit.apiKey, env.livekit.apiSecret);
  }
  return roomClient;
}

function getEgressClient() {
  if (!isLiveKitConfigured()) return null;
  if (!egressClient) {
    egressClient = new EgressClient(getHttpHost(), env.livekit.apiKey, env.livekit.apiSecret);
  }
  return egressClient;
}

export function getWebhookReceiver() {
  if (!isLiveKitConfigured()) return null;
  if (!webhookReceiver) {
    webhookReceiver = new WebhookReceiver(env.livekit.webhookApiKey, env.livekit.apiSecret);
  }
  return webhookReceiver;
}

export function computeAllowedTrackSources({ canSpeak = true, canShareVideo = true, canShareScreen = true }) {
  const sources = [];
  if (canSpeak) sources.push(TrackSource.MICROPHONE);
  if (canShareVideo) sources.push(TrackSource.CAMERA);
  if (canShareScreen) {
    sources.push(TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO);
  }
  return sources;
}

export async function ensureLiveKitRoom(roomName, metadata = {}) {
  const client = getRoomClient();
  if (!client) return null;
  try {
    return await client.createRoom({
      name: roomName,
      emptyTimeout: 300,
      departureTimeout: 120,
      maxParticipants: 100,
      metadata: JSON.stringify(metadata),
    });
  } catch (err) {
    logger.warn({ err, roomName }, 'LiveKit createRoom warning');
    return null;
  }
}

export async function listLiveKitParticipants(roomName) {
  const client = getRoomClient();
  if (!client || !roomName) return null;
  try {
    return await client.listParticipants(roomName);
  } catch (err) {
    const code = err?.code || err?.status;
    if (code === 'not_found' || code === 404 || /does not exist|not found/i.test(err?.message || '')) {
      return [];
    }
    logger.debug({ err, roomName }, 'LiveKit listParticipants check unavailable');
    return null;
  }
}

export async function generateLiveKitParticipantToken({
  roomName,
  identity,
  name,
  role = 'participant',
  canSpeak = true,
  canShareVideo = true,
  canShareScreen = true,
  canPublishData = true,
  metadata = {},
}) {
  if (!isLiveKitConfigured()) {
    throw ApiError.serviceUnavailable(
      'LiveKit Cloud is not configured on the server. Set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET.',
      'LIVEKIT_UNCONFIGURED'
    );
  }

  const token = new AccessToken(env.livekit.apiKey, env.livekit.apiSecret, {
    identity,
    name,
    ttl: '6h',
    metadata: JSON.stringify({ ...metadata, role }),
  });

  const canPublishSources = computeAllowedTrackSources({
    canSpeak,
    canShareVideo,
    canShareScreen,
  });

  token.addGrant({
    roomJoin: true,
    room: roomName,
    roomAdmin: role === 'host' || role === 'cohost',
    canPublish: canPublishSources.length > 0,
    canPublishSources,
    canSubscribe: true,
    canPublishData: Boolean(canPublishData),
    canUpdateOwnMetadata: true,
  });

  return token.toJwt();
}

export async function syncLiveKitParticipantPermissions({
  roomName,
  identity,
  canSpeak,
  canShareVideo,
  canShareScreen,
  role,
}) {
  const client = getRoomClient();
  if (!client) return null;

  const canPublishSources = computeAllowedTrackSources({
    canSpeak,
    canShareVideo,
    canShareScreen,
  });

  try {
    return await client.updateParticipant(roomName, identity, {
      metadata: JSON.stringify({ role }),
      permission: {
        canPublish: canPublishSources.length > 0,
        canPublishSources,
        canSubscribe: true,
        canPublishData: true,
        canUpdateOwnMetadata: true,
      },
    });
  } catch (err) {
    logger.debug({ err, roomName, identity }, 'LiveKit updateParticipant skipped (participant may not be connected)');
    return null;
  }
}

export async function muteParticipantAudioInLiveKit(roomName, identity) {
  const client = getRoomClient();
  if (!client) return;
  try {
    const info = await client.getParticipant(roomName, identity);
    const audioTracks = (info?.tracks || []).filter(
      (t) => t.source === TrackSource.MICROPHONE && !t.muted
    );
    await Promise.all(
      audioTracks.map((t) => client.mutePublishedTrack(roomName, identity, t.sid, true))
    );
  } catch (err) {
    logger.debug({ err, roomName, identity }, 'LiveKit muteParticipant skipped');
  }
}

export async function muteAllAudioInLiveKit(roomName, exceptIdentity = null) {
  const client = getRoomClient();
  if (!client) return;
  try {
    const participants = await client.listParticipants(roomName);
    await Promise.all(
      participants
        .filter((p) => p.identity !== exceptIdentity)
        .flatMap((p) =>
          (p.tracks || [])
            .filter((t) => t.source === TrackSource.MICROPHONE && !t.muted)
            .map((t) => client.mutePublishedTrack(roomName, p.identity, t.sid, true))
        )
    );
  } catch (err) {
    logger.debug({ err, roomName }, 'LiveKit muteAll skipped');
  }
}

export async function removeLiveKitParticipant(roomName, identity) {
  const client = getRoomClient();
  if (!client) return;
  try {
    await client.removeParticipant(roomName, identity);
  } catch (err) {
    logger.debug({ err, roomName, identity }, 'LiveKit removeParticipant skipped');
  }
}

export async function deleteLiveKitRoom(roomName) {
  const client = getRoomClient();
  if (!client) return;
  try {
    await client.deleteRoom(roomName);
  } catch (err) {
    logger.debug({ err, roomName }, 'LiveKit deleteRoom skipped');
  }
}

export async function startLiveKitRoomRecording({ roomName, meetingCode, recordingId, audioOnly = false }) {
  if (livekitTestHandlers?.startEgress) {
    return livekitTestHandlers.startEgress({ roomName, meetingCode, recordingId, audioOnly });
  }
  if (!isEgressS3Configured()) {
    throw ApiError.serviceUnavailable(
      'Server-side LiveKit Egress requires S3 storage credentials (EGRESS_S3_BUCKET/KEY/SECRET).',
      'EGRESS_S3_UNCONFIGURED'
    );
  }
  const client = getEgressClient();
  const ext = audioOnly ? 'ogg' : 'mp4';
  const filepath = `recordings/${meetingCode}/${recordingId}.${ext}`;

  const fileOutput = new EncodedFileOutput({
    fileType: audioOnly ? EncodedFileType.OGG : EncodedFileType.MP4,
    filepath,
    output: {
      case: 's3',
      value: new S3Upload({
        accessKey: env.egressS3.accessKey,
        secret: env.egressS3.secretKey,
        region: env.egressS3.region || 'us-east-1',
        bucket: env.egressS3.bucket,
        ...(env.egressS3.endpoint ? { endpoint: env.egressS3.endpoint, forcePathStyle: true } : {}),
      }),
    },
  });

  const info = await client.startRoomCompositeEgress(
    roomName,
    { file: fileOutput },
    {
      layout: 'grid',
      audioOnly,
    }
  );

  return {
    egressId: info.egressId,
    s3Bucket: env.egressS3.bucket,
    s3Key: filepath,
    format: ext,
  };
}

export async function stopLiveKitEgress(egressId) {
  if (livekitTestHandlers?.stopEgress) {
    return livekitTestHandlers.stopEgress(egressId);
  }
  const client = getEgressClient();
  if (!client || !egressId) return null;
  return client.stopEgress(egressId);
}

export async function getEgressInfo(egressId) {
  if (livekitTestHandlers?.getEgressInfo) {
    return livekitTestHandlers.getEgressInfo(egressId);
  }
  const client = getEgressClient();
  if (!client || !egressId) return null;
  try {
    const list = await client.listEgress({ egressId });
    return Array.isArray(list) ? list[0] || null : null;
  } catch (err) {
    logger.debug({ err, egressId }, 'LiveKit listEgress lookup failed');
    return null;
  }
}

export async function listActiveEgress({ roomName = '' } = {}) {
  if (livekitTestHandlers?.listActiveEgress) {
    return livekitTestHandlers.listActiveEgress({ roomName });
  }
  const client = getEgressClient();
  if (!client) return [];
  try {
    const list = await client.listEgress({
      ...(roomName ? { roomName } : {}),
      active: true,
    });
    return Array.isArray(list) ? list : [];
  } catch (err) {
    logger.debug({ err, roomName }, 'LiveKit listActiveEgress lookup failed');
    return [];
  }
}

export async function checkLiveKitHealth() {
  if (!isLiveKitConfigured()) {
    return { configured: false, reachable: false, status: 'unconfigured' };
  }
  const client = getRoomClient();
  try {
    const rooms = await client.listRooms();
    return {
      configured: true,
      reachable: true,
      status: 'connected',
      activeRoomsCount: Array.isArray(rooms) ? rooms.length : 0,
    };
  } catch (err) {
    return {
      configured: true,
      reachable: false,
      status: 'error',
      error: err?.message || 'Unable to query LiveKit rooms',
    };
  }
}
