"use client";

import { ErrorPanel } from "@/components/layout/error-panel";

export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <ErrorPanel title="The scene faltered." body="Something went wrong while loading this page." error={error} retry={retry} back={{ href: "/", label: "Home" }} />
    </main>
  );
}
