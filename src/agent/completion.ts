// Verification debt: the agent must not claim success for an action whose outcome it has not seen. An action's result
// normally shows the page after it (observe: 'diff'), so debt arises only when the result does not show what the action
// did. A later observation can confirm a requested page condition, but cannot identify an unspecified write.
import type { Result } from '@src/browser-control';
import type { DebtItem, GoalProgress } from '@src/store/types';
import { PAGE_ACTIONS } from './tools';

export interface DebtEntry extends DebtItem {
  /** The tab's revision when the action's result was read; a later page state must be newer. */
  rev: number;
  /** Explicit page condition fingerprint. Null means wait cannot establish the entire condition. */
  pageCheck?: string | null;
  /** The fields were verified and the submit never ran. Its requested result is still pending. */
  recoveryOnly?: boolean;
  /** A failed field receipt cannot be repaired by observing an unrelated page change. */
  fieldUnverified?: boolean;
  deliveryUnknown?: boolean;
  /** Only a viewport inspection may be satisfied by a fresh read without an explicit expected outcome. */
  inspectionOnly?: boolean;
}

interface FormResult {
  receipts?: NonNullable<Result['receipt']>[];
  submitted?: boolean;
  submission?: 'verified' | 'awaiting-check' | 'unverified' | 'not-dispatched';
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

/** Only a host pre-dispatch marker with complete field receipts can distinguish
 * an obstructed submit from an uncertain write. Older errors stay closed. */
export function coveredSubmit(tool: string, result: Result): boolean {
  if (
    tool !== 'fill_form' ||
    result.ok ||
    result.error?.code !== 'OBSCURED' ||
    typeof result.error.delivered !== 'boolean' ||
    result.pending?.length ||
    result.pageError ||
    result.receipt
  )
    return false;
  const data = result.data as FormResult | undefined;
  return (
    data?.submission === 'not-dispatched' &&
    data.submitted === false &&
    data.failedAt === undefined &&
    !!data.receipts?.length &&
    data.receipts.some(r => r.dispatched === true) === result.error.delivered &&
    data.receipts.every(
      r =>
        r.action === 'set' &&
        r.postcondition?.status === 'met' &&
        typeof r.dispatched === 'boolean' &&
        r.reachedTarget !== false &&
        !r.navigation &&
        !r.newTab,
    )
  );
}

export function fieldUnverified(tool: string, result: Result): boolean {
  if (tool !== 'set' && tool !== 'fill_form' && tool !== 'upload') return false;
  if (!result.ok)
    return !coveredSubmit(tool, result) && (result.error?.delivered === true || result.error?.delivered === 'unknown');
  if (tool === 'upload') {
    const r = result.receipt;
    return r?.dispatched !== true || r.fileReadback !== 'met';
  }
  if (tool === 'set') {
    const r = result.receipt;
    return r?.postcondition?.status !== 'met' || r.dispatched === 'unknown' || r.reachedTarget === false;
  }
  const data = result.data as FormResult | undefined;
  const receipts = data?.receipts;
  // A checked search Enter uses one receipt for both the field and the navigation.
  const combined =
    receipts?.length === 1 &&
    receipts[0].action === 'set' &&
    receipts[0].mechanism === 'insert-text' &&
    !!receipts[0].navigation &&
    receipts[0].dispatched === true &&
    receipts[0].reachedTarget === true &&
    data?.submitted &&
    !unprovenSubmit(tool, result);
  const fields = !combined && (data?.submitted || data?.submission) ? receipts?.slice(0, -1) : receipts;
  return (
    data?.failedAt !== undefined ||
    !fields?.length ||
    fields.some(r => r.postcondition?.status !== 'met' || r.dispatched === 'unknown' || r.reachedTarget === false)
  );
}

/** Whether a page action's result leaves its outcome unseen. */
export function createsDebt(tool: string, result: Result | undefined): boolean {
  if (!PAGE_ACTIONS.has(tool) || !result || coveredSubmit(tool, result)) return false;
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
export async function pageCheck(
  condition: Record<string, unknown>,
  url?: string,
  recoveryOnly = false,
): Promise<string | null> {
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
  // A blocked submit can be replaced by an authorized search on another path of the same origin.
  // Actual dispatched actions keep their original, stricter scope.
  const scope = contains === undefined && !recoveryOnly ? page.href : page.origin;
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
    return 'refused: field or search destination not verified. No further input sent. Inspect the current page with snapshot or read. Do not repeat the write or submit. Report partial and identify the missing proof.';
  if (open.every(d => d.recoveryOnly))
    return 'refused: the submit was not sent. Do not refill. Verify the requested results with a targeted search and wait on that tab, or report partial.';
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

// Only positive, explicit instructions can add these minimum checks. They never dispatch an
// action or grant permission. Existing receipt debt remains independent and survives a correction.
export function interactionChecks(text: string): NonNullable<GoalProgress['needed']> {
  const needed: NonNullable<GoalProgress['needed']> = [];
  const clauses = text.split(/(?:^|[.!?;,\n]|\band\b|\bthen\b)\s*/i).map(s => s.replace(/^please\s+/i, ''));
  if (clauses.some(c => /^double[ -]?click\b/i.test(c))) needed.push('double-click');
  if (clauses.some(c => /^right[ -]?click\b/i.test(c))) needed.push('right-click');
  if (clauses.some(c => /^(draw|paint|sketch)\s+\S/i.test(c))) needed.push('drawing');
  return needed;
}

type Comparison = NonNullable<GoalProgress['comparison']>;

function productWords(text: string): string {
  return text
    .toLowerCase()
    .replace(/(\d)\s+(gb|tb|mb|ml|kg)\b/g, '$1$2')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// Only the direct user's named price comparison sets requirements. A page, tool
// argument or model summary cannot add a store, grant access or satisfy a read.
export function priceRequest(text: string): Comparison | undefined {
  const prompt = text.slice(0, 1200).replace(/\s+/g, ' ');
  if (!/\b(?:prices?|pricing|costs?|cheapest|lowest|deals?)\b/i.test(prompt)) return;
  const match =
    /\b(?:prices?\s+(?:of|for)|costs?\s+(?:of|for)|cheapest|compare(?: the)?|find)\s+(.{2,140}?)\s*(?:\s+(?:across|from|at|on|between)\s+|[.!?]\s*compare\s+)(.+?)(?=[.!?](?:\s|$)|;|$)/i.exec(
      prompt,
    );
  if (!match) return;
  const item = productWords(
    match[1]
      .replace(
        /^(?:the\s+)?(?:(?:lowest|best|current|cheapest|latest|online|retail)\s+)*(?:prices?|costs?)\s+(?:of|for)\s+/i,
        '',
      )
      .replace(/^(?:(?:the|a|an|brand-new|new)\s+)+/i, '')
      .replace(/\s+(?:available\s+)?in\s+[^,]+$/i, '')
      .replace(/\s+prices?$/i, ''),
  );
  // A second instruction ("and report it") isn't another store.
  const [list] = match[2].split(
    /(?:,|\band\b)\s*(?:then\s+)?(?:report|show|return|tell|present|include|compare|verify|check|summarize|give|do not)\b/i,
  );
  const names = [...new Set(list.split(/\s*(?:,|\band\b|\bvs\b\.?|&)\s*/i).filter(Boolean))];
  if (!item || names.length < 2 || names.some(n => !/^[a-z0-9][a-z0-9. -]{0,39}$/i.test(n))) return;
  return { item, sources: names.map(name => ({ name })) };
}

const amount = /(?:₹|INR\b|Rs\.?|USD\b|EUR\b|GBP\b|[$£€])\s*\d[\d,]*(?:\.\d{1,2})?(?![\d.])/gi;

// One explicit, successful read of a product detail block. Never use navigation
// text, SERP snippets, model assertions or different frames to supply a price.
export function observePrice(request: Comparison, result: Result, requestedTab?: number): number | undefined {
  if (!result.ok || result.pending?.length || result.pageError) return;
  const data = result.data as
    { content?: string; readSource?: { tabId: number; url: string; title: string } } | undefined;
  const source = data?.readSource;
  if (!source || !data?.content || (requestedTab !== undefined && source.tabId !== requestedTab)) return;
  if (!URL.canParse(source.url)) return;
  const url = new URL(source.url);
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (
    url.protocol !== 'https:' ||
    url.pathname === '/' ||
    /\/(?:search|results|category|s)(?:\/|$)/i.test(url.pathname) ||
    /\b(?:search results|results for|search for)\b/i.test(source.title)
  )
    return;
  const seller = request.sources.find(({ name }) => {
    const key = name.toLowerCase().replace(/ /g, '');
    if (key.includes('.')) return key === host;
    const parts = host.split('.');
    return (
      (parts.length === 2 || (parts.length === 3 && /^(co|com)$/.test(parts[1]) && parts[2].length === 2)) &&
      parts[0].replace(/-/g, '') === key.replace(/-/g, '')
    );
  });
  if (!seller || seller.price) return;
  const item = ' ' + request.item + ' ';
  const matches = (s: string) => (' ' + productWords(s) + ' ').includes(item);
  const lines = data.content
    .slice(0, 6000)
    .split('\n')
    .map(s => s.trim())
    .filter(Boolean);
  const start = lines.findIndex(s => s.length <= 240 && !s.includes('](') && matches(s));
  if (!matches(source.title) || start < 0) return;
  const block = lines.slice(start, start + 7);
  if (
    /\b(?:refurbished|renewed|pre-owned|out of stock|unavailable|sold out)\b/i.test([source.title, ...block].join(' '))
  )
    return;
  // A discount label and its amount may be on separate lines. Do not
  // attribute other products or incidental amounts in a nearby block.
  const conditional =
    /\b(?:bank|card|coupon|exchange|emi|monthly|discount|cashback|mrp|save|was|off|from|installments?|trade-in)\b|\]\(/i;
  const prices = block.flatMap((line, i) => {
    if (conditional.test(line) || (i > 0 && conditional.test(block[i - 1]))) return [];
    const values = line.match(amount) ?? [];
    const label = line.replace(amount, '').replace(/[*:|]/g, '').trim();
    return /^(?:(?:(?:current|sale|our|list|selling|retail)\s+)?price)?$/i.test(label) || (i === 0 && matches(label))
      ? values
      : [];
  });
  if (prices.length !== 1) return;
  seller.price = prices[0];
  return source.tabId;
}

export function comparisonReport(request: Comparison): string {
  return request.sources.map(s => '- ' + s.name + ' — ' + (s.price ?? 'no verified price')).join('\n');
}

export function supportedComparison(request: Comparison, summary: string): boolean {
  const canonical = (price: string) =>
    price
      .toLowerCase()
      .replace(/[\s,]/g, '')
      .replace(/^(?:inr|rs\.?)/, '₹')
      .replace(/\.00$/, '');
  const lines = summary.split('\n');
  return (
    request.sources.every(
      s =>
        s.price &&
        lines.some(line => {
          const prices = line.match(amount) ?? [];
          return (
            line.toLowerCase().includes(s.name.toLowerCase()) &&
            prices.length === 1 &&
            canonical(prices[0]) === canonical(s.price!)
          );
        }),
    ) &&
    (summary.match(amount) ?? []).every(value =>
      request.sources.some(s => s.price && canonical(s.price) === canonical(value)),
    )
  );
}
