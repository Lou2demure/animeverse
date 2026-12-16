"use client";

import { ErrorPanel } from "@/components/layout/error-panel";

export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="mt-10">
      <ErrorPanel
        title="This page couldn't load."
        body="Your saved data is safe. Try again, or come back in a moment."
        error={error}
        retry={retry}
        back={{ href: "/home", label: "Go home" }}
      />
    </div>
  );
}
