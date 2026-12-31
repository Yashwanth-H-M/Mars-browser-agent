// `fill_form`: set several fields in order, one receipt per field, stopping at the first error;
// then optionally activate a submit control. Each field goes through `set`, so its mechanism, read-back and the
// confirmation gate are the same as for a single `set`. An expectation is checked after the last action (the submit
// control's click, or else the last field's `set`) and reported in that action's receipt.
import { hintFor, isLayerError, LayerError } from '../../protocol/errors';
import type { FillFormArgs } from '../../protocol/schemas';
import type { ActionReceipt } from '../../protocol/results';
import type { ToolContext, ToolOutcome } from '../controller';
import { receiptLines } from '../text';
import { checkExpectation } from '../interaction/evidence';
import { click } from './act';
import { withPageState } from './navigate';
import { set } from './text';

export interface FillData {
  receipts: ActionReceipt[];
  /** Index of the field that failed, when one did. */
  failedAt?: number;
  /** True only after observing the requested page transition, never just an activation. */
  submitted: boolean;
  submission?: 'verified' | 'awaiting-check' | 'unverified' | 'not-dispatched';
}

export async function fillForm(ctx: ToolContext, args: FillFormArgs): Promise<ToolOutcome> {
  // A field is not its own submit button. Only a single, independently
  // recognized GET search can use the guarded Enter path instead.
  const submit = args.submit;
  if (submit && 'ref' in submit && args.fields.some(({ target }) => 'ref' in target && target.ref === submit.ref)) {
    const field = args.fields[0];
    if (args.fields.length !== 1 || typeof field.value !== 'string')
      throw new LayerError('INVALID_ARGUMENT', 'Choose a distinct submit control. No fields were changed.');
    const outcome = await set(
      ctx,
      {
        target: field.target,
        value: field.value,
        submit: true,
        intent: args.intent,
        expect: args.expect,
        observe: args.observe,
        timeoutMs: args.timeoutMs,
      },
      'search-only',
    );
    const r = outcome.receipt;
    const submitted =
      !!r?.navigation && r.dispatched === true && r.postcondition?.status === 'met' && !outcome.pageError;
    return {
      ...outcome,
      data: { receipts: r ? [r] : [], submitted, submission: submitted ? 'verified' : 'unverified' } satisfies FillData,
      lines: [
        submitted
          ? 'Verified the search URL after Enter. Read the results before reporting them.'
          : 'Search unverified. Inspect the page without resubmitting. Report only observed blockers.',
      ],
    };
  }
  const receipts: ActionReceipt[] = [];
  const lines = (list = receipts) =>
    list.flatMap((r, i) => receiptLines(r).map((l, k) => (k ? `   ${l}` : `${i + 1}. ${l}`)));
  for (let i = 0; i < args.fields.length; i++) {
    const field = args.fields[i];
    try {
      const outcome = await set(ctx, {
        target: field.target,
        value: field.value,
        intent: args.intent,
        // The call's expectation is checked after its last action: the submit control, or else the last field.
        expect: !args.submit && i === args.fields.length - 1 ? args.expect : undefined,
        observe: 'none',
        timeoutMs: args.timeoutMs,
      });
      if (outcome.receipt) receipts.push(outcome.receipt);
      if (
        outcome.receipt?.postcondition?.status !== 'met' ||
        outcome.receipt.dispatched === 'unknown' ||
        outcome.receipt.reachedTarget === false ||
        outcome.receipt.navigation ||
        outcome.receipt.newTab ||
        outcome.pageError
      ) {
        throw new LayerError('STATE_UNCHANGED', 'Field readback was not confirmed on the original page.', {
          delivered: true,
        });
      }
    } catch (error) {
      const set = receipts.slice(0, i).some(r => r.dispatched !== false);
      const delivered = set ? true : isLayerError(error) ? error.delivered : 'unknown';
      const code = isLayerError(error) ? error.code : 'INTERNAL';
      const message = error instanceof Error ? error.message : String(error);
      // The hint is for the whole call. The failed field's own hint may say a retry is safe, which is true
      // of that field alone; once an earlier field was set, repeating the call would set it again.
      const hint = set
        ? `${i === 1 ? 'Field 1 is' : `Fields 1 to ${i} are`} already set, so do not repeat the whole call: take a new snapshot and continue from field ${i + 1}. ${hintFor(code, true)}`
        : isLayerError(error)
          ? error.hint
          : undefined;
      throw new LayerError(
        code,
        `Field ${i + 1} of ${args.fields.length} failed: ${message} ${i ? `Verified ${i} earlier field(s). ` : ''}No later fields were touched${args.submit ? ' and the submit control was not activated' : ''}.`,
        {
          delivered,
          hint,
          details: isLayerError(error) ? error.details : undefined,
          partial: { data: { receipts, failedAt: i, submitted: false } satisfies FillData, lines: lines() },
        },
      );
    }
  }
  let submission: FillData['submission'];
  let last = receipts.at(-1);
  if (args.submit) {
    // A pre-existing message, a button-state change or an unrelated DOM mutation cannot prove submission.
    const expected = args.expect;
    const pageCondition = expected && [expected.text, expected.url, expected.textGone].some(v => v?.trim());
    const before = pageCondition ? await checkExpectation(ctx, null, expected).catch(() => undefined) : undefined;
    const outcome = await click(ctx, {
      target: args.submit,
      intent: args.intent,
      expect: args.expect,
      observe: 'none',
      timeoutMs: args.timeoutMs,
    }).catch((error: unknown) => {
      const code = isLayerError(error) ? error.code : 'INTERNAL';
      // Only the submit hit-test is known not to have sent input.
      const covered = isLayerError(error) && error.code === 'OBSCURED' && error.delivered === false;
      throw new LayerError(
        code,
        `Every field was set, but the submit control failed: ${error instanceof Error ? error.message : error}`,
        {
          delivered: !covered || receipts.some(r => r.dispatched !== false),
          hint: covered
            ? 'Fields verified. The covered submit was not sent. Do not refill. Observe the page, then use a targeted Enter for an authorized search or navigate to another source. Verify results before reporting success.'
            : `Every field is already set, so do not repeat the whole call: take a new snapshot and deal with the submit control by itself. ${hintFor(code, true)}`,
          details: isLayerError(error) ? error.details : undefined,
          partial: {
            data: {
              receipts,
              submitted: false,
              ...(covered ? { submission: 'not-dispatched' } : {}),
            } satisfies FillData,
            lines: lines(),
          },
        },
      );
    });
    last = outcome.receipt;
    if (last) receipts.push(last);
    submission = 'unverified';
    if (before?.status === 'unmet' && last?.dispatched === true && last.reachedTarget === true && !outcome.pageError) {
      submission = last.postcondition?.status === 'met' ? 'verified' : 'awaiting-check';
    }
  }
  const submitted = submission === 'verified';
  const status = !args.submit
    ? ''
    : submitted
      ? ' · submission matched the requested page condition'
      : ' · submission unverified. Do not repeat the action.' +
        (submission === 'awaiting-check' ? ' Check the original page condition with wait.' : '');
  return withPageState(ctx, args.observe, {
    data: { receipts, submitted, ...(submission ? { submission } : {}) } satisfies FillData,
    // Expose the final receipt to the normal verification, interruption and batch-stop paths. The renderer prints it once.
    receipt: last,
    lines: [`fill_form · ${args.fields.length} fields${status}`, ...lines(last ? receipts.slice(0, -1) : receipts)],
  });
}
