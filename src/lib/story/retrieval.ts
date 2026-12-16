import { env } from "@/lib/config/env";
import { rankMemories } from "./memory";
import type { StoryMemory } from "./types";

/**
 * Memory retrieval behind a small interface, so a smarter retriever (for
 * example semantic search with embeddings) can be added later without
 * touching the story engine. The built-in "local" retriever is free and
 * needs no external service: importance + recency + who's present + keyword
 * overlap with light stemming.
 *
 * To add one: implement MemoryRetriever, add its name to MEMORY_RETRIEVER in
 * env.ts, and register it below. A retriever that calls a paid service must
 * fall back to the local one when that service fails.
 */
export type RetrievalQuery = {
  /** The turn being played. */
  turn: number;
  /** Characters on stage, plus anyone the player mentioned. */
  presentIds: string[];
  /** What the player just said or did. */
  input: string;
};

export type MemoryRetriever = {
  readonly name: string;
  retrieve(memories: StoryMemory[], query: RetrievalQuery, limits?: { total?: number; perCharacter?: number }): Promise<StoryMemory[]>;
};

export const localRetriever: MemoryRetriever = {
  name: "local",
  async retrieve(memories, query, limits) {
    return rankMemories(memories, query, limits);
  },
};

const RETRIEVERS: Record<string, MemoryRetriever> = { local: localRetriever };

export function getMemoryRetriever(): MemoryRetriever {
  return RETRIEVERS[env().MEMORY_RETRIEVER] ?? localRetriever;
}

/** Runs a retriever, falling back to the local one if it fails. */
export async function retrieveMemories(memories: StoryMemory[], query: RetrievalQuery, retriever = getMemoryRetriever()): Promise<StoryMemory[]> {
  if (retriever === localRetriever) return localRetriever.retrieve(memories, query);
  try {
    return await retriever.retrieve(memories, query);
  } catch (err) {
    console.warn(`[memory] ${retriever.name} retriever failed, using local:`, err instanceof Error ? err.message : err);
    return localRetriever.retrieve(memories, query);
  }
}
