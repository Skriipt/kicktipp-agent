import type { Cheerio } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';

const disabled = '[disabled], optgroup[disabled] option';

export function enabledOptions(select: Cheerio<AnyNode>): Cheerio<Element> {
  return select.find('option').not(disabled);
}

/** Keep the displayed answer, reminder checks and submitted form in agreement. */
export function selectedOptions(select: Cheerio<AnyNode>): Cheerio<Element> {
  const marked = select.find('option[selected]');
  if (select.is('[multiple]')) return marked.not(disabled);
  // A single dropdown defaults to the first enabled option. An explicitly
  // selected disabled placeholder contributes no value to the form.
  if (marked.length) return marked.last().not(disabled);
  return Number(select.attr('size')) > 1 ? marked : enabledOptions(select).first();
}
