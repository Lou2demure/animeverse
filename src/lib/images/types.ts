export type ImageKind = "sprite" | "background" | "cinematic" | "portrait" | "cover";

export type ReferenceImage = {
  /** Raw bytes of a stored reference image. */
  bytes: Uint8Array;
  mimeType: string;
  /** User-provided category/description ("main outfit", "angry expression"...). */
  description: string;
};

export type ImageRequest = {
  kind: ImageKind;
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  /** Used when the provider supports reference conditioning. */
  references?: ReferenceImage[];
  seed?: number;
};

export type GeneratedImage = {
  bytes: Uint8Array;
  mimeType: string;
  provider: string;
  model: string | null;
  seed?: number;
};

export type ImageProviderCapabilities = {
  referenceImages: boolean;
  maxReferences: number;
  transparentBackground: boolean;
};

/**
 * Independent of the LLM layer. Real adapters (Phase 6) implement this for a
 * specific vendor and register in ./registry.ts.
 */
export interface ImageProvider {
  readonly id: string;
  readonly isMock: boolean;
  readonly capabilities: ImageProviderCapabilities;
  generate(req: ImageRequest): Promise<GeneratedImage>;
}
