"use client";

import { useState } from "react";

const OTHER = "__other__";

type Group = { label: string; options: readonly string[] };

/**
 * A dropdown of ready-made choices with an "Others" entry at the end.
 * Choosing "Others" shows a text box to type a value that isn't in the list;
 * a saved value that isn't in the list opens in that text box.
 */
export function SelectOrOther({
    value, onChange, options, groups, placeholder = "Select…", otherPlaceholder = "Type here", required, disabled, className = "",
}: {
    value: string | null | undefined;
    onChange: (v: string) => void;
    /** Flat list of choices (or use `groups`). */
    options?: readonly string[];
    /** Choices under headings. */
    groups?: readonly Group[];
    placeholder?: string;
    otherPlaceholder?: string;
    required?: boolean;
    disabled?: boolean;
    className?: string;
}) {
    const all = groups ? groups.flatMap((g) => g.options) : options ?? [];
    const current = value ?? "";
    const inList = all.some((o) => o === current);
    const [picked, setPicked] = useState(false);
    const other = picked || (current !== "" && !inList);

    return (
        <div className="space-y-1.5">
            <select
                value={other ? OTHER : current}
                required={required && !other}
                disabled={disabled}
                onChange={(e) => {
                    if (e.target.value === OTHER) {
                        setPicked(true);
                        onChange("");
                    } else {
                        setPicked(false);
                        onChange(e.target.value);
                    }
                }}
                className={className}
            >
                <option value="" disabled>{placeholder}</option>
                {groups
                    ? groups.map((g) => (
                        <optgroup key={g.label} label={g.label}>
                            {g.options.map((o) => <option key={`${g.label}:${o}`} value={o}>{o}</option>)}
                        </optgroup>
                    ))
                    : all.map((o) => <option key={o} value={o}>{o}</option>)}
                <option value={OTHER}>Others (type your own)</option>
            </select>
            {other && (
                <input
                    autoFocus={picked}
                    required={required}
                    disabled={disabled}
                    value={current}
                    onChange={(e) => onChange(e.target.value)}
                    placeholder={otherPlaceholder}
                    className={className}
                />
            )}
        </div>
    );
}
