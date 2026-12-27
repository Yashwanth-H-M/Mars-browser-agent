// Verification debt: the agent must not claim success for an action whose outcome it has not seen. An action's result
// normally shows the page after it (observe: 'diff'), so debt arises only when the result does not show what the action
// did. A later observation can confirm a requested page condition, but cannot identify an unspecified write.
import type { Result } from '@src/browser-control';
import type { DebtItem } from '@src/store/types';
import { PAGE_ACTIONS } from './tools';

export interface DebtEntry extends DebtItem {
  /** The tab's revision when the action's result was read; a later page state must be newer. */
  rev: number;
  /** Explicit page condition fingerprint. Null means wait cannot establish the entire condition. */
  pageCheck?: string | null;
  /** A failed field receipt cannot be repaired by observing an unrelated page change. */
  fieldUnverified?: boolean;
  deliveryUnknown?: boolean;
  /** Only a viewport inspection may be satisfied by a fresh read without an explicit expected outcome. */
  inspectionOnly?: boolean;
}

interface FormResult {
  receipts?: NonNullable<Result['receipt']>[];
  submitted?: boolean;
  submission?: 'verified' | 'awaiting-check' | 'unverified';
  failedAt?: number;
}

/** Older submitted flags recorded only a click. They are not proof on restore. */
export function unprovenSubmit(tool: string, result: Result): boolean {
  if (tool !== 'fill_form') return false;
  const data = result.data as FormResult | undefined;
  if (!data?.submitted) return data?.submission === 'unverified';
  return (
    data.submission !== 'verified' ||
    result.receipt?.dispatched !== true ||
    result.receipt.reachedTarget !== true ||
    result.receipt.postcondition?.status !== 'met'
  );
}

export function fieldUnverified(tool: string, result: Result): boolean {
  if (tool !== 'set' && tool !== 'fill_form') return false;
  if (!result.ok) return result.error?.delivered === true || result.error?.delivered === 'unknown';
  if (tool === 'set') {
    const r = result.receipt;
    return r?.postcondition?.status !== 'met' || r.dispatched === 'unknown' || r.reachedTarget === false;
  }
  const data = result.data as FormResult | undefined;
  const receipts = data?.receipts;
  const fields = data?.submitted || data?.submission ? receipts?.slice(0, -1) : receipts;
  return (
    data?.failedAt !== undefined ||
    !fields?.length ||
    fields.some(r => r.postcondition?.status !== 'met' || r.dispatched === 'unknown' || r.reachedTarget === false)
  );
}

/** Whether a page action's result leaves its outcome unseen. */
export function createsDebt(tool: string, result: Result | undefined): boolean {
  if (!PAGE_ACTIONS.has(tool) || !result) return false;
  if (!result.ok) return result.error?.delivered === true || result.error?.delivered === 'unknown';
  if (fieldUnverified(tool, result) || unprovenSubmit(tool, result)) return true;
  if (tool === 'fill_form' && (result.data as FormResult | undefined)?.submission === 'awaiting-check') return true;
  const r = result.receipt;
  if (r?.dispatched === 'unknown') return true;
  if (result.pageError || result.pending?.length) return true;
  if (
    r &&
    (r.effect.verdict === 'none' || r.effect.verdict === 'unattributable') &&
    r.postcondition?.status !== 'met'
  ) {
    return true;
  }
  if (r?.postcondition?.status === 'unmet') return true;
  return false;
}

/** A label for the refusal and the final answer: "click button «Submit» on tab 12". */
export function debtLabel(tool: string, result: Result | undefined, tabId: number): string {
  const target = result?.receipt?.target ?? (result?.error ? result.error.code : '');
  return `${tool}${target ? ` ${target}` : ''} on tab ${tabId}`;
}

/** Bind a page expectation to a later wait without copying page text or URL into the run record. */
export async function pageCheck(condition: Record<string, unknown>, url?: string): Promise<string | null> {
  const { text, textGone, url: contains } = condition;
  const parts = [text, textGone, contains];
  if (
    !url ||
    !parts.some(v => v !== undefined) ||
    parts.some(v => v !== undefined && (typeof v !== 'string' || !v.trim()))
  )
    return null;
  if (condition.value !== undefined || condition.checked !== undefined || condition.gone !== undefined) return null;
  if (!URL.canParse(url)) return null;
  const page = new URL(url);
  if (page.protocol !== 'https:' && page.protocol !== 'http:') return null;
  // A URL condition explicitly permits a location change within the same origin.
  const scope = contains === undefined ? page.href : page.origin;
  const bytes = new TextEncoder().encode(JSON.stringify([scope, ...parts]));
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))));
}

/** Whether a later result on the tab is evidence of its state after the action. */
export function clearsDebt(tool: string, result: Result, item: DebtEntry, checked?: string | null): boolean {
  if (item.deliveryUnknown || item.fieldUnverified || !result.ok || result.pageError || result.pending?.length)
    return false;
  const page = result.page;
  if (!page || page.tabId !== item.tabId || page.rev < item.rev) return false;
  if (item.pageCheck !== undefined) {
    const met = (result.data as { met?: string } | undefined)?.met;
    return tool === 'wait' && !!checked && item.pageCheck === checked && !!met && met !== 'time';
  }
  // Older records carry no inspection flag. Never infer authority or proof from their human-readable label.
  return item.inspectionOnly === true && ['snapshot', 'find', 'read', 'screenshot'].includes(tool);
}

/** The refusal of done(success) while debt is left. */
export function refusal(open: DebtEntry[]): string {
  if (open.some(d => d.deliveryUnknown))
    return 'refused: delivery unknown. Inspect without making changes and report partial. Ask the user to check before retrying.';
  if (open.some(d => d.fieldUnverified))
    return 'refused: field readback failed or was unavailable. Do not repeat the write or submit. Finish with partial and identify the affected field.';
  if (open.some(d => d.pageCheck === null))
    return 'refused: outcome not verified. Do not repeat the action. Finish with partial and describe the missing proof.';
  if (open.some(d => d.pageCheck !== undefined))
    return (
      'refused: unresolved page check for ' +
      open.map(d => d.label).join(', ') +
      '. Use wait with the original text, textGone or url conditions on that tab. Do not repeat the action. If proof is unavailable, finish with partial.'
    );
  if (open.some(d => !d.inspectionOnly))
    return (
      'refused: unverified outcome for ' +
      open.map(d => d.label).join(', ') +
      '. A different page change cannot verify it. Do not repeat the action. Finish with partial and state what is uncertain.'
    );
  return 'refused: inspect the updated viewport using snapshot, find or read before claiming success.';
}

/** Include a host-authored account of failed field checks and lost tabs. */
export function unverifiedLines(items: DebtEntry[]): string[] {
  return items
    .filter(
      d =>
        !d.inspectionOnly ||
        d.state === 'unverifiable' ||
        d.deliveryUnknown ||
        d.fieldUnverified ||
        d.pageCheck !== undefined,
    )
    .map(d =>
      d.deliveryUnknown
        ? `${d.label}: delivery unknown. Check before retrying.`
        : d.state === 'unverifiable'
          ? `${d.label}: not verified, the tab closed.`
          : d.fieldUnverified
            ? `${d.label}: field not verified. Check the value before continuing.`
            : d.pageCheck !== undefined
              ? `${d.label}: expected page change not verified. Inspect it before continuing.`
              : `${d.label}: outcome not verified. Check before retrying.`,
    );
}
