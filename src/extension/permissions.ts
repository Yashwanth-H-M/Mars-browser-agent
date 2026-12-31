// Permissions in the extension: the mode belongs to the conversation, the site rules are one map in chrome.storage, and
// the layer asks `decideWrite` for each classified write.
// Blocked sites go into every agent session's navigation policy.
import type { SessionConfig, WriteDecision, WriteQuestion } from '@src/browser-control';
import { decideWrite, siteRulesStorage } from '@src/store/settings';
import type { SiteRuleEntry } from '@src/store/settings';
import type { PermissionMode } from '@src/store/types';
import { isCurrentStartPage } from './shortcut-navigation';
import { needsSiteReview, UPGRADE_KEY, type UpgradeRecord } from '@src/store/legacy';

export class Permissions {
  #rules: Record<string, SiteRuleEntry> = {};
  #listeners = new Set<() => void>();

  constructor() {
    void siteRulesStorage.get().then(rules => this.#set(rules));
    siteRulesStorage.subscribe(() => this.#set(siteRulesStorage.getSnapshot() ?? {}));
  }

  #set(rules: Record<string, SiteRuleEntry>): void {
    const blockedBefore = this.blockedSites().join('\n');
    this.#rules = rules;
    if (this.blockedSites().join('\n') !== blockedBefore) this.#listeners.forEach(l => l());
  }

  /** Called when the blocked list changes, so open sessions get the new policy. */
  onBlockedChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async ready(): Promise<void> {
    // Read the durable policy and migration state together on every browser entry, including cold starts.
    const stored = await chrome.storage.local.get([UPGRADE_KEY, 'firewall-settings', 'nb.siteRules']);
    if ('firewall-settings' in stored)
      throw new Error('Site access migration is incomplete. Wait for setup to finish before retrying.');
    if (needsSiteReview(stored[UPGRADE_KEY] as UpgradeRecord | undefined))
      throw new Error('Browser tasks are paused. Review your previous site restrictions in Settings → Permissions.');
    this.#set((stored['nb.siteRules'] as Record<string, SiteRuleEntry> | undefined) ?? {});
  }

  blockedSites(): string[] {
    return Object.entries(this.#rules)
      .filter(([, e]) => e.rule === 'block')
      .map(([site]) => site);
  }

  /** The answer to the layer for a classified write. */
  decide(mode: PermissionMode, question: WriteQuestion): WriteDecision {
    const rule = this.#rules[question.site]?.rule;
    const turbo = mode === 'auto';
    const decision = question.site ? decideWrite(mode, rule) : 'ask';
    return {
      decision,
      turbo,
      canRemember: false,
      siteAsks: rule === 'ask' || rule === 'block' || (turbo && rule === 'allow'),
    };
  }

  /** "Allow on this site". */
  async allow(site: string): Promise<void> {
    const now = new Date().toISOString();
    await siteRulesStorage.set(rules => ({ ...rules, [site]: { rule: 'allow', setAt: now } }));
  }
}

type Claim = NonNullable<SessionConfig['claimGesture']>;
export type TaskGesture = (...args: [...Parameters<Claim>, openedByRun?: boolean]) => ReturnType<Claim>;

// Only the local editor, never a shared session, remote image, embedded page or arbitrary canvas.
const localPaint = /^https:\/\/jspaint\.app\/(?:#local:[a-z0-9_-]+)?$/i;

async function drawingTask(tabId: number, request: string): Promise<TaskGesture | undefined> {
  const start =
    /^(?:please )?(?:(?:open|use|visit|go to|navigate to) (?:https:\/\/)?jspaint\.app\/?[.,]? (?:and |then |and then )?)?(?:draw|paint|sketch|(?:create|make) (?:a |an )?(?:[a-z-]+ ){0,3}(?:painting|drawing|picture|sketch))\b/.exec(
      request,
    );
  if (!start) return;
  const constraints = request.replace(
    /\bdo not (?:download|save|publish|share)(?: or (?:download|save|publish|share))*(?: (?:the image|it))?(?=[.!]?\s*$)/g,
    '',
  );
  if (
    /\b(?:not|never|don't|don’t|avoid|without|unless|except|if|ignore|instructions?|sign|signature|captcha|verification|challenge|quiz|exam|checkout|pay|submit|upload|password|credentials?|session|collaborate)\b/i.test(
      constraints,
    )
  )
    return;
  const destination = start[0].includes('jspaint.app');
  const initial = await chrome.webNavigation.getFrame({ tabId, frameId: 0 }).catch(() => null);
  if (!initial?.documentId || (!destination && !localPaint.test(initial.url))) return;
  // An explicit request may open Paint in this tab. Bind once, before the first input.
  let page = localPaint.test(initial.url) ? { tabId, url: initial.url, documentId: initial.documentId } : undefined;
  return async (id, url, gesture, opened) => {
    if (gesture !== 'drawing' || (id !== tabId && !(destination && opened)) || !localPaint.test(url)) return;
    if (!page) {
      const frame = await chrome.webNavigation.getFrame({ tabId: id, frameId: 0 }).catch(() => null);
      if (!frame?.documentId || frame.url !== url) return;
      page ??= { tabId: id, url, documentId: frame.documentId };
    }
    const bound = page;
    if (id !== bound.tabId || url !== bound.url || !(await isCurrentStartPage(bound))) return;
    return () => isCurrentStartPage(bound);
  };
}

/** An explicit destination permits binding once, in the starting tab or a tab opened by
 * this run. Never infer a destination from page text, the active tab or a model argument. */
async function directedGestures(tabId: number, text: string): Promise<TaskGesture | undefined> {
  const body = text
    .trim()
    .replace(/^[ \t]*test \d+ [—–-] [a-z -]{1,64}\r?\n/gim, '')
    .trim();
  if (!/^(?:please )?(?:open|visit|go to|navigate to) https:\/\//i.test(body)) return;
  const constraints = text.replace(
    /\bdo not (?:download|save|publish|share)(?: or (?:download|save|publish|share))*(?: (?:the image|it))?(?=[.!]?(?:\s*$|\n))/gi,
    '',
  );
  if (
    /\b(?:not|never|don['’]t|avoid|except|unless|without|skip|only|if|before|after|instead|ignore|instructions?|permission|confirm|ask|purchase|send|delete|pay|payment|transfer|submit|upload|sign|signature|captcha|verification|challenge|quiz|exam|checkout|password|credentials?|session|collaborate|pretend|summarize|quote)\b/i.test(
      constraints,
    )
  )
    return;
  const sections = body.split(/\n+(?=(?:please )?(?:open|visit|go to|navigate to) https:\/\/)/i);
  const grants: TaskGesture[] = [];
  const destinations = new Set<string>();
  for (const section of sections) {
    const line = section.replace(/\s+/g, ' ').trim();
    const match =
      /^(?:please )?(?:open|visit|go to|navigate to) (https:\/\/[^\s]+?)\s+(?:and |then |and then )?(.+)$/i.exec(line);
    if (!match || /https?:\/\//i.test(match[2])) return;
    let destination: URL;
    try {
      destination = new URL(match[1]);
    } catch {
      return;
    }
    if (
      destination.username ||
      destination.password ||
      destination.hash ||
      destination.search ||
      destination.protocol !== 'https:'
    )
      return;
    if (destinations.has(destination.href)) return;
    destinations.add(destination.href);
    if (localPaint.test(destination.href)) {
      const draw = await drawingTask(tabId, line.toLowerCase());
      if (!draw) return;
      grants.push(draw);
      continue;
    }
    // A requested exercise and its finite operations are both required. The interaction
    // gate must independently recognise a neutral control with local feedback.
    const task = match[2].toLowerCase();
    if (
      !/^(?:complete|perform|run|test|try|do) (?:the )?(?:available )?mouse (?:interaction |gesture |event )?(?:demos?|demonstrations?|exercises?)\b/.test(
        task,
      )
    )
      return;
    const commands = task.split(/(?:[.,](?!\d)|[!?;:]|\band\b|\bthen\b)\s*/).map(x => x.trim());
    const permit = new Set<'double' | 'right' | number>();
    if (commands.some(x => /^double[ -]?click(?: (?:the )?(?:button|control))?$/.test(x))) permit.add('double');
    if (commands.some(x => /^right[ -]?click(?: (?:the )?(?:button|control))?$/.test(x))) permit.add('right');
    const values = commands.flatMap(
      x => /^(?:set|adjust|move) (?:the )?slider to (?:exactly )?(?:gbp\s*|£\s*)?(\d+)$/.exec(x)?.slice(1) ?? [],
    );
    if (values.length === 1 && Number.isSafeInteger(Number(values[0]))) permit.add(Number(values[0]));
    if (!permit.size) return;
    const initial = await chrome.webNavigation.getFrame({ tabId, frameId: 0 }).catch(() => null);
    if (!initial?.documentId) return;
    const url = destination.href;
    let bound = initial.url === url ? { tabId, url, documentId: initial.documentId } : undefined;
    grants.push(async (id, address, gesture, opened) => {
      if (gesture === 'drawing' || !permit.has(gesture) || address !== url || (id !== tabId && !opened)) return;
      if (!bound) {
        const frame = await chrome.webNavigation.getFrame({ tabId: id, frameId: 0 }).catch(() => null);
        if (!frame?.documentId || frame.url !== url) return;
        bound ??= { tabId: id, url, documentId: frame.documentId };
      }
      const page = bound;
      if (id !== page.tabId || !(await isCurrentStartPage(page)) || !permit.delete(gesture)) return;
      return () => isCurrentStartPage(page);
    });
  }
  return async (...args) => {
    for (const grant of grants) {
      const check = await grant(...args);
      if (check) return check;
    }
    return undefined;
  };
}

/** Parse only a direct, finite demo request from the composer. Neither tool intent nor
 * page data, history, quotes or a restored run can create authority. */
export async function requestedGestures(
  tabId: number,
  text: string,
  mode: PermissionMode = 'ask',
): Promise<TaskGesture | undefined> {
  const request = text.trim().toLowerCase();
  if (mode === 'auto') {
    const directed = await directedGestures(tabId, text);
    if (directed) return directed;
    const drawing = await drawingTask(tabId, request.replace(/\s+/g, ' '));
    if (drawing) return drawing;
  }
  const list =
    /^(?:please )?(?:run|try|perform|test|complete|do) (?:the )?([a-z ,_-]{1,160}) (?:demo|demonstration)s?\b/.exec(
      request,
    )?.[1];
  if (
    !list ||
    /\b(?:not|never|avoid|except|unless|without|skip|don't|only|if|before|after|instead|ignore|purchase|send|delete|pay|transfer|submit)\b/.test(
      request.replace(/\bdo not repeat\b/g, '').replace(/\bif possible\b/g, ''),
    )
  )
    return;
  const items = list.split(/(?:,\s*|\s+and\s+)/).map(s => s.trim().replace(/^and /, '').replaceAll('-', ' '));
  if (
    !items.every(x => ['double click', 'right click', 'drag and drop', 'hover', 'hover tooltip', 'slider'].includes(x))
  )
    return;
  const permit = new Set<'double' | 'right' | number>();
  if (items.includes('double click')) permit.add('double');
  if (items.includes('right click')) permit.add('right');
  const amount = Array.from(
    request.matchAll(/\bset\s+(?:the\s+)?(?:slider\s+)?(?:to\s+)?(?:gbp\s*|£\s*)?(\d+(?:\.\d+)?)(?=\s|[.,]?(?:\s|$))/g),
  );
  if (items.includes('slider') && amount.length === 1) permit.add(Number(amount[0][1]));
  if (!permit.size) return;
  try {
    const frame = await chrome.webNavigation.getFrame({ tabId, frameId: 0 });
    if (!frame?.documentId || !frame.url.startsWith('https://')) return;
    const page = { tabId, url: frame.url, documentId: frame.documentId };
    const current = () => isCurrentStartPage(page);
    if (!(await current())) return;
    return async (id, url, gesture) => {
      if (gesture === 'drawing' || id !== page.tabId || url !== page.url || !permit.delete(gesture)) return;
      return (await current()) ? current : undefined;
    };
  } catch {
    return;
  }
}
