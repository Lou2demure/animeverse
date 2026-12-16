"use client";

import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { ListInput } from "@/components/ui/list-input";
import { RELATIONSHIP_TYPES } from "@/lib/data/schemas";
import { cn } from "@/lib/utils/cn";
import type { FieldDef } from "@/components/characters/character-fields";

/** Renders one declarative field bound to a value. */
export function BoundField({
  def,
  value,
  onChange,
  error,
  idPrefix = "f",
}: {
  def: FieldDef;
  value: unknown;
  onChange: (v: unknown) => void;
  error?: string;
  idPrefix?: string;
}) {
  const id = `${idPrefix}-${def.path.replace(/\./g, "-")}`;
  const invalid = Boolean(error);
  const errorCls = invalid ? "border-danger" : undefined;
  return (
    <Field label={def.label} htmlFor={id} hint={def.hint} error={error} className={cn(def.wide && "sm:col-span-2")}>
      {def.kind === "text" && (
        <Input
          id={id}
          value={(value as string | null) ?? ""}
          onChange={(e) => onChange(e.target.value)}
          placeholder={def.placeholder}
          aria-invalid={invalid}
          className={errorCls}
        />
      )}
      {def.kind === "textarea" && (
        <Textarea
          id={id}
          value={(value as string | null) ?? ""}
          onChange={(e) => onChange(e.target.value)}
          placeholder={def.placeholder}
          rows={def.rows ?? 3}
          aria-invalid={invalid}
          className={cn("min-h-0", errorCls)}
        />
      )}
      {def.kind === "list" && (
        <ListInput
          id={id}
          value={(value as string[]) ?? []}
          onChange={onChange}
          placeholder={def.placeholder ?? "Type and press Enter"}
          suggestions={def.suggestions}
          maxItems={def.maxItems}
          maxLength={def.maxLength}
          invalid={invalid}
        />
      )}
      {def.kind === "relationship" && (
        <Select id={id} value={(value as string) ?? "strangers"} onChange={(e) => onChange(e.target.value)}>
          {RELATIONSHIP_TYPES.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}
