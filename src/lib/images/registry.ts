import "server-only";
import { env } from "@/lib/config/env";
import { MockImageProvider } from "./providers/mock";
import type { ImageProvider } from "./types";

type Factory = () => ImageProvider;

/**
 * Image providers are selected by IMAGE_PROVIDER. Add a real adapter by
 * implementing ImageProvider and registering a factory here, e.g.
 *   registerImageProvider("fal", () => new FalImageProvider(env().FAL_KEY!))
 */
const factories = new Map<string, Factory>([["mock", () => new MockImageProvider()]]);

export function registerImageProvider(id: string, factory: Factory) {
  factories.set(id, factory);
}

let instance: ImageProvider | null = null;

export function getImageProvider(): ImageProvider {
  if (instance) return instance;
  const id = env().IMAGE_PROVIDER;
  const factory = factories.get(id);
  if (!factory) {
    console.warn(`[images] Unknown IMAGE_PROVIDER "${id}", falling back to mock.`);
    instance = new MockImageProvider();
  } else {
    instance = factory();
  }
  return instance;
}
