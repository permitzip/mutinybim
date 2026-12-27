"use client";

import { NativeSelect, NativeSelectOption } from "./components/ui/fields";
import type { ColumnAlign, ScheduleColumnDef } from "./contracts";

const CHOICES: readonly (readonly [ColumnAlign, string])[] = [
  ["center", "Centered"],
  ["left", "Left"],
  ["right", "Right"],
];

export function columnAlignWords(align: ColumnAlign): string {
  return align === "center" ? "text centered" : `text on the ${align}`;
}

/** The column with this alignment. Centered is what a column without one prints, so it stores nothing. */
export function withAlign(column: ScheduleColumnDef, align: ColumnAlign): ScheduleColumnDef {
  const { align: _was, ...rest } = column;
  return align === "center" ? rest : { ...rest, align };
}

/** Where a column's text sits in its cells on paper. The grid on screen doesn't change. */
export function ColumnAlignSelect({ column, value, disabled, onChange }: { readonly column: string; readonly value: ColumnAlign | undefined; readonly disabled?: boolean; readonly onChange: (align: ColumnAlign) => void }) {
  return (
    <NativeSelect
      aria-label={`Text of ${column} on paper`}
      title="Where this column's text sits in its cells on paper"
      value={value ?? "center"}
      disabled={disabled}
      onChange={(e) => {
        const picked = CHOICES.find(([align]) => align === e.target.value);
        if (picked) onChange(picked[0]);
      }}
    >
      {CHOICES.map(([align, words]) => (
        <NativeSelectOption key={align} value={align}>
          {words}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}
