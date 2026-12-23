"use client";

import { ErrorPanel } from "@/components/layout/error-panel";

export default function PlayError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <ErrorPanel
        title="This story couldn't load."
        body="Nothing is lost: your story is saved. Try again, or pick the story from your list."
        error={error}
        retry={retry}
        back={{ href: "/stories", label: "Your stories" }}
      />
    </main>
  );
}
