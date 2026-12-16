/** URLs for the signed-in user's private files (served by /api/files). */
export type AssetBucket = "character-images" | "scene-assets";

export function assetUrl(bucket: AssetBucket, path: string | null | undefined): string | null {
  return path ? `/api/files/${bucket}/${path}` : null;
}

/** Thumbnail when there is one, otherwise the original. */
export function thumbUrl(bucket: AssetBucket, file: { storagePath: string; thumbnailPath: string | null }): string {
  return assetUrl(bucket, file.thumbnailPath ?? file.storagePath)!;
}
