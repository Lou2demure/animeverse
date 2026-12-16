"use client";

import { useState, useTransition } from "react";
import { Copy, Pencil, Trash2 } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { deleteCharacterAction, duplicateCharacterAction } from "@/lib/characters/actions";

export function CharacterActions({ characterId, name }: { characterId: string; name: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap gap-2">
        <ButtonLink href={`/characters/${characterId}/edit`} size="sm" icon={<Pencil className="h-4 w-4" />}>
          Edit
        </ButtonLink>
        <Button
          variant="secondary"
          size="sm"
          disabled={pending}
          icon={<Copy className="h-4 w-4" />}
          onClick={() =>
            start(async () => {
              const res = await duplicateCharacterAction(characterId);
              if (res && !res.ok) setError(res.error);
            })
          }
        >
          {pending ? "Duplicating…" : "Duplicate"}
        </Button>
        <ConfirmButton
          icon={<Trash2 className="h-4 w-4" />}
          title={`Delete ${name}?`}
          body="This removes the character, their reference images, and their place in any scenario casts. This can't be undone."
          onConfirm={async () => {
            const res = await deleteCharacterAction(characterId);
            if (res && !res.ok) setError(res.error);
          }}
        >
          Delete
        </ConfirmButton>
      </div>
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
