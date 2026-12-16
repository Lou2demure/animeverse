"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { deleteStoryAction } from "@/lib/story/actions";

export function DeleteStoryButton({ storyId, title }: { storyId: string; title: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <ConfirmButton
        variant="ghost"
        icon={<Trash2 className="h-4 w-4" />}
        title={`Delete "${title}"?`}
        body="This playthrough, its dialogue, memories and relationships are deleted for good. The scenario and characters stay."
        onConfirm={async () => {
          const res = await deleteStoryAction(storyId);
          if (!res.ok) setError(res.error);
          else router.refresh();
        }}
      >
        Delete
      </ConfirmButton>
      {error && <span className="text-xs text-danger">{error}</span>}
    </>
  );
}
