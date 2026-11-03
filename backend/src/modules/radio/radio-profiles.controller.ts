import type { RequestHandler, Response } from 'express';
import { AppError } from '../../core/errors/app-error.js';
import { logger } from '../../core/logging/logger.js';
import { sendLegacyError, sendLegacySuccess } from './radio-http.js';
import { attachAssetSchema, createProfileSchema, deviceOverrideSchema, deviceProfileSchema, toDeviceOverrideInput, toProfileInput, updateProfileSchema, uuidSchema } from './radio-profiles.schema.js';
import type { RadioProfilesService } from './radio-profiles.service.js';

// Expected service errors keep the legacy status/message; unexpected ones keep the legacy status with a generic message.
function sendFailure(res: Response, error: unknown, fallbackMessage: string, fallbackStatus: number) {
  if (error instanceof AppError) return sendLegacyError(res, error.message, error.statusCode);
  logger.error({ err: error }, 'Radio profile request failed');
  return sendLegacyError(res, fallbackMessage, fallbackStatus);
}

const invalidProfileId = (res: Response) => sendLegacyError(res, 'Invalid radio profile ID', 400, 'INVALID_RADIO_PROFILE_ID');
const invalidDeviceId = (res: Response) => sendLegacyError(res, 'Invalid device ID', 400, 'INVALID_DEVICE_ID');

export function createRadioProfilesController(service: RadioProfilesService) {
  const list: RequestHandler = async (_req, res) => {
    try { return sendLegacySuccess(res, { profiles: await service.list() }, 'Radio profiles fetched'); }
    catch (error) { return sendFailure(res, error, 'Failed to fetch radio profiles', 500); }
  };

  const create: RequestHandler = async (req, res) => {
    const body = createProfileSchema.safeParse(req.body);
    if (!body.success) return sendLegacyError(res, 'Invalid radio profile payload', 400, 'INVALID_RADIO_PROFILE');
    try { return sendLegacySuccess(res, { profile: await service.create({ ...toProfileInput(body.data), name: body.data.name }) }, 'Radio profile created'); }
    catch (error) { return sendFailure(res, error, 'Create failed', 400); }
  };

  const get: RequestHandler = async (req, res) => {
    const id = uuidSchema.safeParse(req.params['id']);
    if (!id.success) return invalidProfileId(res);
    try { return sendLegacySuccess(res, { profile: await service.get(id.data) }, 'Radio profile fetched'); }
    catch (error) { return sendFailure(res, error, 'Fetch failed', 500); }
  };

  const update: RequestHandler = async (req, res) => {
    const id = uuidSchema.safeParse(req.params['id']);
    if (!id.success) return invalidProfileId(res);
    const body = updateProfileSchema.safeParse(req.body);
    if (!body.success) return sendLegacyError(res, 'Invalid radio profile payload', 400, 'INVALID_RADIO_PROFILE');
    try { return sendLegacySuccess(res, { profile: await service.update(id.data, toProfileInput(body.data)) }, 'Radio profile updated'); }
    catch (error) { return sendFailure(res, error, 'Update failed', 400); }
  };

  const remove: RequestHandler = async (req, res) => {
    const id = uuidSchema.safeParse(req.params['id']);
    if (!id.success) return invalidProfileId(res);
    try { await service.delete(id.data); return sendLegacySuccess(res, null, 'Radio profile deleted'); }
    catch (error) { return sendFailure(res, error, 'Delete failed', 400); }
  };

  const attachAsset: RequestHandler = async (req, res) => {
    const id = uuidSchema.safeParse(req.params['id']);
    if (!id.success) return invalidProfileId(res);
    const body = attachAssetSchema.safeParse(req.body);
    if (!body.success) return sendLegacyError(res, 'Invalid radio profile asset payload', 400, 'INVALID_RADIO_PROFILE_ASSET');
    try {
      const asset = await service.attachAsset(id.data, { songId: body.data.song_id, slotType: body.data.slot_type, sortOrder: body.data.sort_order ?? null });
      return sendLegacySuccess(res, { asset }, 'Radio profile asset attached');
    } catch (error) { return sendFailure(res, error, 'Attach failed', 400); }
  };

  const detachAsset: RequestHandler = async (req, res) => {
    const id = uuidSchema.safeParse(req.params['id']);
    const songId = uuidSchema.safeParse(req.params['songId']);
    if (!id.success || !songId.success) return sendLegacyError(res, 'Invalid radio profile asset ID', 400, 'INVALID_RADIO_PROFILE_ASSET_ID');
    const slotType = req.params['slotType'];
    if (slotType !== 'jingle' && slotType !== 'ad') return sendLegacyError(res, 'Invalid slot_type', 400);
    try { await service.detachAsset(id.data, songId.data, slotType); return sendLegacySuccess(res, null, 'Radio profile asset detached'); }
    catch (error) { return sendFailure(res, error, 'Detach failed', 400); }
  };

  const assignDevice: RequestHandler = async (req, res) => {
    const deviceId = uuidSchema.safeParse(req.params['deviceId']);
    if (!deviceId.success) return invalidDeviceId(res);
    const body = deviceProfileSchema.safeParse(req.body ?? {});
    if (!body.success) return sendLegacyError(res, 'Invalid radio profile assignment', 400, 'INVALID_RADIO_PROFILE_ASSIGNMENT');
    try { return sendLegacySuccess(res, { device: await service.assignDevice(deviceId.data, body.data.radio_profile_id ?? null) }, 'Device profile assignment updated'); }
    catch (error) { return sendFailure(res, error, 'Assignment failed', 400); }
  };

  const overrideDevice: RequestHandler = async (req, res) => {
    const deviceId = uuidSchema.safeParse(req.params['deviceId']);
    if (!deviceId.success) return invalidDeviceId(res);
    const body = deviceOverrideSchema.safeParse(req.body);
    if (!body.success) return sendLegacyError(res, 'Invalid radio profile override', 400, 'INVALID_RADIO_PROFILE_OVERRIDE');
    try { return sendLegacySuccess(res, { device: await service.updateDeviceOverride(deviceId.data, toDeviceOverrideInput(body.data)) }, 'Device override updated'); }
    catch (error) { return sendFailure(res, error, 'Override update failed', 400); }
  };

  return { list, create, get, update, remove, attachAsset, detachAsset, assignDevice, overrideDevice };
}
