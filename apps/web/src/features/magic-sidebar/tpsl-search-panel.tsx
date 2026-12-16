"use client";

import { Field } from "@/components/field";
import { useSearchTpSlOrders } from "@symmio/trading-react";
import { Input } from "@symmio/ui/components/input";
import { LiveResult } from "./live-result";
import type { MagicMethodPanelProps } from "./magic-types";
import { magicInputPersistKey, usePersistentPinState } from "./magic-value-store";

/**
 * Parse a comma- or space-separated list of quote ids. Negative ids are
 * temporary instant-open ids the handler may still store orders under; `0` is
 * no quote. Any bad entry makes the whole list invalid, so a typo never
 * silently drops an id from the search.
 */
function parseQuoteIds(value: string): number[] | undefined {
  const parts = value.split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) return undefined;
  const ids = parts.map((part) => (/^-?\d+$/.test(part) ? Number(part) : Number.NaN));
  return ids.every((id) => Number.isSafeInteger(id) && id !== 0) ? ids : undefined;
}

/** Magic-method panel polling `searchTpSlOrders({ quoteIds })`: the live TP/SL legs of the listed quotes. */
export function TpSlSearchPanel({ intervalMs, enabled, initialInput, persistKey, seedToken }: MagicMethodPanelProps) {
  const [value, setValue] = usePersistentPinState(magicInputPersistKey(persistKey), initialInput ?? "", seedToken);
  const quoteIds = parseQuoteIds(value);
  const active = enabled && quoteIds !== undefined;

  const query = useSearchTpSlOrders({
    quoteIds,
    query: { enabled: active, refetchInterval: active ? intervalMs : false, refetchIntervalInBackground: true },
  });

  return (
    <div className="flex flex-col gap-3">
      <Field label="quoteIds (comma-separated)" htmlFor="magic-tpsl-search-quote-ids">
        <Input
          id="magic-tpsl-search-quote-ids"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="101, 102"
          aria-invalid={value.trim().length > 0 && quoteIds === undefined}
        />
      </Field>
      <LiveResult
        query={{
          data: query.data,
          dataUpdatedAt: query.dataUpdatedAt,
          isFetching: query.isFetching,
          error: query.error,
        }}
        active={active}
        idleHint="Enter one or more quote ids to start polling."
        persistKey={persistKey}
      />
    </div>
  );
}
