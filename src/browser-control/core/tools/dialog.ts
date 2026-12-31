// `handle_dialog`: accept or dismiss the JavaScript dialog open on the tab. When the dialog came from a press (of a
// mouse button or a key), the held-back release goes out once it closes, and the result says when that release was
// withheld from the page.
import { LayerError } from '../../protocol/errors';
import type { HandleDialogArgs } from '../../protocol/schemas';
import { checkCancelled, type ToolContext, type ToolOutcome } from '../controller';
import { withPageState } from './navigate';
import { dialogDetail } from '../text';
import { PAY_WORDS } from '../interaction/classify';
import { isSecretField } from '../perception/masking';
import type { ProbeState } from '../../probe';
import { siteOf } from '../site';
import type { UserStepDetails } from '../../protocol/results';

export async function handleDialog(ctx: ToolContext, args: HandleDialogArgs): Promise<ToolOutcome> {
  const tab = ctx.tab();
  const dialog = tab.dialog;
  // An intercepted file chooser is dismissed here, or answered with `upload`.
  if (!dialog && tab.fileChooser) {
    if (args.accept) {
      throw new LayerError(
        'INVALID_ARGUMENT',
        'A file chooser is open: answer it with upload, or dismiss it with accept false.',
      );
    }
    tab.fileChooser = null;
    tab.pending = tab.pending.filter(m => m.kind !== 'file-chooser');
    return { lines: ['handle_dialog · the file chooser was dismissed; no file was chosen'] };
  }
  if (!dialog) throw new LayerError('INVALID_ARGUMENT', 'No JavaScript dialog is open on this tab');
  // Keep dialog identity and mode bound until dispatch. Never treat a pending prompt as an instruction.
  let recheck: (() => Promise<boolean>) | undefined;
  if (ctx.session.handover && args.accept && dialog.type !== 'alert') {
    const tabUrl = (await ctx.controller.host.tabs.get(tab.tabId))?.url ?? '';
    const site = siteOf(tabUrl);
    const question = { category: 'action' as const, site, tabId: tab.tabId };
    const answer = await ctx.session.decideWrite?.(question);
    const pay = PAY_WORDS.test(dialog.message) || /(?:[$€£₹¥]\s*\d|\d\s*(?:USD|INR|EUR|GBP)\b)/i.test(dialog.message);
    const secret = isSecretField({} as ProbeState, dialog.message);
    if (answer?.turbo && !pay && !secret) {
      if (!site || answer.decision !== 'run' || answer.siteAsks)
        throw new LayerError('URL_NOT_ALLOWED', 'Dialog blocked by site policy.');
      recheck = async () => {
        const current = await ctx.session.decideWrite?.(question);
        return (
          current?.turbo === true &&
          current.decision === 'run' &&
          !current.siteAsks &&
          (await ctx.controller.host.tabs.get(tab.tabId))?.url === tabUrl
        );
      };
    } else
      throw new LayerError(
        'USER_STEP',
        `The page asks for a decision in a browser dialog (${dialogDetail(dialog)}). Answering it is the user's step: nothing was sent.${dialog.hasBrowserHandler ? '' : ' Chrome cannot show this dialog to the user.'}`,
        {
          details: {
            reason: answer?.turbo ? (pay ? 'pay' : 'secret') : 'prompt',
            target: dialogDetail(dialog),
            site: siteOf(tabUrl),
            hasBrowserHandler: dialog.hasBrowserHandler,
          } satisfies UserStepDetails,
        },
      );
  }
  const attachment = await ctx.attach();
  if (recheck && !(await recheck())) throw new LayerError('TARGET_CHANGED', 'Dialog policy changed.');
  checkCancelled(ctx);
  if (ctx.tabId !== tab.tabId || !ctx.session.hasTab(tab.tabId))
    throw new LayerError('TAB_NOT_IN_SESSION', 'The dialog tab is no longer shared.');
  if (attachment.detached || tab.attachment !== attachment || tab.dialog !== dialog)
    throw new LayerError('TARGET_CHANGED', 'The dialog changed before input. Observe again.');
  let finish!: () => void;
  const closed = new Promise<void>(resolve => {
    finish = resolve;
  });
  const off = attachment.cdp.on('Page.javascriptDialogClosed', finish, { sessionId: dialog.sessionId });
  const timer = setTimeout(finish, 2000);
  try {
    tab.actionSeq++;
    await attachment.cdp.send(dialog.sessionId, 'Page.handleJavaScriptDialog', {
      accept: args.accept,
      ...(args.promptText !== undefined ? { promptText: args.promptText } : {}),
    });
    await closed;
  } finally {
    clearTimeout(timer);
    off();
  }
  checkCancelled(ctx, true);
  if (tab.dialog === dialog)
    throw new LayerError('TIMEOUT', 'The dialog response was sent but closure could not be verified.', {
      delivered: 'unknown',
    });
  // The release the dialog held back, if any: the page state is read after it.
  const released = tab.released;
  tab.released = null;
  const withheld = await Promise.race([released, new Promise<undefined>(resolve => setTimeout(resolve, 2_000))]);
  // Let the page run what the dialog was blocking before the page state is read.
  await new Promise(resolve => setTimeout(resolve, 100));
  return withPageState(ctx, args.observe, {
    data: { type: dialog.type, message: dialog.message, accepted: args.accept },
    lines: [`handle_dialog · ${args.accept ? 'accepted' : 'dismissed'} ${dialogDetail(dialog)}`],
    notices: withheld ? [withheld] : [],
  });
}
