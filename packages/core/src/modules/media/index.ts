/**
 * Public entry of the media module (P2-03): uploads straight to object storage, checked
 * images, and links at chosen sizes. The rules also have a dependency-free entry for the
 * browser: `@zkzok/core/media/rules`.
 * @module media
 */
export {
  createImgproxyUrlBuilder,
  type ImageVariant,
  type ImgproxyConfig,
  type MediaUrlBuilder,
} from './delivery.ts';
export * from './rules.ts';
export { MEDIA_STATUSES, mediaAssets, type MediaStatus } from './schema.ts';
export {
  MediaError,
  confirmMediaUpload,
  deleteMedia,
  deleteMediaRecords,
  importMediaFromUrl,
  listReadyMedia,
  requestMediaUpload,
  saveMediaAltTexts,
  type MediaAsset,
  type MediaErrorCode,
  type MediaUpload,
  type MediaUploadInput,
} from './service.ts';
export {
  createS3MediaStorage,
  ensureMediaBucket,
  type MediaStorage,
  type MediaStorageConfig,
  type StoredObject,
  type UploadForm,
} from './storage.ts';
export { readMediaConfig } from './config.ts';
export {
  RemoteFetchError,
  fetchRemoteFile,
  isBlockedAddress,
  type RemoteFetchOptions,
  type RemoteFetchProblem,
} from './remote.ts';
