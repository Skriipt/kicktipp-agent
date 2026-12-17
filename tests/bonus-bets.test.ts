import { saveForm } from './helpers/saved-form.js';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Page } from '../src/http/page.js';
import { CookieJar } from '../src/http/cookie-jar.js';
import { fetchBonusQuestions, fetchBonusBets, placeBonusBets } from '../src/core.js';
import { mockFetch, page as htmlPage, type RecordedRequest } from './helpers/mock-fetch.js';

const BASE = 'https://www.kicktipp.com';
const BONUS_URL = `${BASE}/cape/predict?bonus=true`;

const TEAMS = [
  ['81', 'FC Bayern München'],
  ['7', 'Borussia Dortmund'],
  ['16', 'FC St. Pauli'],
  ['18', '1. FC Heidenheim'],
  ['15', 'Holstein Kiel'],
] as const;

function options(selected = '-1'): string {
  return [
    `<option value="-1"${selected === '-1' ? ' selected' : ''}>---</option>`,
    ...TEAMS.map(
      ([value, text]) =>
        `<option value="${value}"${selected === value ? ' selected' : ''}>${text}</option>`,
    ),
  ].join('');
}

function select(name: string, selected = '-1'): string {
  return `<select name="${name}">${options(selected)}</select>`;
}

/**
 * Kicktipp-shaped bonus form: one single-dropdown question plus a
 * three-dropdown ranking (relegation). Names use the same bracketed
 * `foo[id].tipp` pattern as match bets.
 */
function bonusForm(ranking: string[] = []): string {
  return `<div id="kicktipp-content"><form method="post" action="/cape/predict">
    <input type="hidden" name="bonus" value="true">
    <table id="tippabgabeFragen"><tbody>
      <tr>
        <td>1</td>
        <td>Who will be champion?</td>
        <td>${select('tippabgabeFragenForms[111].tipp')}</td>
      </tr>
      <tr>
        <td>2</td>
        <td>Who will be relegated?</td>
        <td>
          ${select('tippabgabeFragenForms[222].tipp', ranking[0])}
          ${select('tippabgabeFragenForms[223].tipp', ranking[1])}
          ${select('tippabgabeFragenForms[224].tipp', ranking[2])}
        </td>
      </tr>
    </tbody></table>
    <button type="submit" name="submitbutton" value="save">save</button>
  </form></div>`;
}

function bonusPage(stored = bonusForm()) {
  const { fetchImpl, calls } = mockFetch(req => {
    if (req.method === 'GET' && req.url.startsWith(BONUS_URL)) return htmlPage(stored);
    stored = saveForm(stored, req.body);
    return htmlPage('saved');
  });
  return { page: new Page(new CookieJar(), fetchImpl), calls };
}

function fields(req: RecordedRequest | undefined): URLSearchParams {
  return new URLSearchParams(req?.body || '');
}

let tmp: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kicktipp-bonus-'));
  vi.stubEnv('KICKTIPP_DATA_DIR', tmp);
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('fetchBonusQuestions', () => {
  it('reads every dropdown on a ranking question', async () => {
    const { page } = bonusPage();
    const questions = await fetchBonusQuestions(page, 'cape');
    expect(questions).toHaveLength(2);
    expect(questions[0]).toMatchObject({
      question: 'Who will be champion?',
      selects: [{ name: 'tippabgabeFragenForms[111].tipp' }],
    });
    expect(questions[1].question).toBe('Who will be relegated?');
    expect(questions[1].selects.map((s) => s.name)).toEqual([
      'tippabgabeFragenForms[222].tipp',
      'tippabgabeFragenForms[223].tipp',
      'tippabgabeFragenForms[224].tipp',
    ]);
  });
});

describe('fetchBonusBets', () => {
  function pageWith(html: string) {
    const { fetchImpl } = mockFetch((req) =>
      req.method === 'GET' && req.url.startsWith(BONUS_URL) ? htmlPage(html) : htmlPage('saved'),
    );
    return new Page(new CookieJar(), fetchImpl);
  }

  it('reads the selected answers while the round is open', async () => {
    const page = pageWith(`<div id="kicktipp-content"><form method="post" action="/cape/predict">
      <table id="tippabgabeFragen"><tbody>
        <tr><td>1</td><td>Who will be champion?</td><td>${select('tippabgabeFragenForms[111].tipp', '81')}</td></tr>
        <tr><td>2</td><td>Who will be relegated?</td><td>
          ${select('tippabgabeFragenForms[222].tipp', '16')}
          ${select('tippabgabeFragenForms[223].tipp')}
          ${select('tippabgabeFragenForms[224].tipp')}
        </td></tr>
      </tbody></table>
    </form></div>`);

    const answers = await fetchBonusBets(page, 'cape');
    expect(answers).toEqual([
      { question: 'Who will be champion?', answers: ['FC Bayern München'], editable: true },
      { question: 'Who will be relegated?', answers: ['FC St. Pauli'], editable: true },
    ]);
  });

  it('still reports the placed answers after the deadline locks the form', async () => {
    // Once closed, Kicktipp prints the answer as text with no <select>.
    const page = pageWith(`<div id="kicktipp-content"><table id="tippabgabeFragen"><tbody>
      <tr><td>1</td><td>Who will be champion?</td><td>FC Bayern München</td></tr>
      <tr><td>2</td><td>Who will be relegated?</td><td>FC St. Pauli, 1. FC Heidenheim, Holstein Kiel</td></tr>
    </tbody></table></div>`);

    const answers = await fetchBonusBets(page, 'cape');
    expect(answers).toEqual([
      { question: 'Who will be champion?', answers: ['FC Bayern München'], editable: false },
      {
        question: 'Who will be relegated?',
        answers: ['FC St. Pauli, 1. FC Heidenheim, Holstein Kiel'],
        editable: false,
      },
    ]);
  });

  it('marks an open but unanswered question as editable with no answers', async () => {
    const page = pageWith(`<div id="kicktipp-content"><form method="post" action="/cape/predict">
      <table id="tippabgabeFragen"><tbody>
        <tr><td>1</td><td>Who will be champion?</td><td>${select('tippabgabeFragenForms[111].tipp')}</td></tr>
      </tbody></table></form></div>`);
    const answers = await fetchBonusBets(page, 'cape');
    expect(answers).toEqual([{ question: 'Who will be champion?', answers: [], editable: true }]);
  });

  it('returns nothing when the page has no bonus table at all', async () => {
    const page = pageWith('<div id="kicktipp-content"><p>Nothing here</p></div>');
    expect(await fetchBonusBets(page, 'cape')).toEqual([]);
  });
});

describe('placeBonusBets', () => {
  it('can replace a full ranking together with another answer', async () => {
    const { page, calls } = bonusPage(bonusForm(['7', '81', '16']));
    const placed = await placeBonusBets(
      page,
      'cape',
      [
        'Who will be champion?=FC Bayern München',
        'Who will be relegated?=FC St. Pauli',
        'Who will be relegated?=1. FC Heidenheim',
        'Who will be relegated?=Holstein Kiel',
      ],
      true,
      'mcp:place_bonus_bets',
    );

    expect(placed).toEqual([
      { question: 'Who will be champion?', answer: 'FC Bayern München' },
      { question: 'Who will be relegated?', answer: 'FC St. Pauli' },
      { question: 'Who will be relegated?', answer: '1. FC Heidenheim' },
      { question: 'Who will be relegated?', answer: 'Holstein Kiel' },
    ]);

    const body = fields(calls.find((c) => c.method === 'POST'));
    expect(body.get('tippabgabeFragenForms[111].tipp')).toBe('81');
    expect(body.get('tippabgabeFragenForms[222].tipp')).toBe('16');
    expect(body.get('tippabgabeFragenForms[223].tipp')).toBe('18');
    expect(body.get('tippabgabeFragenForms[224].tipp')).toBe('15');
  });

  it('names the question, not the answer, when nothing matches', async () => {
    const { page } = bonusPage();
    await expect(
      placeBonusBets(page, 'cape', ['Not a real question?=FC Bayern München'], false),
    ).rejects.toThrow(/No bonus question found matching: "Not a real question\?"/);
  });

  it('fills the next empty ranking slot instead of overwriting the first', async () => {
    const { page, calls } = bonusPage(bonusForm(['16']));
    await placeBonusBets(page, 'cape', ['Who will be relegated?=1. FC Heidenheim'], true);

    const body = fields(calls.find((c) => c.method === 'POST'));
    expect(body.get('tippabgabeFragenForms[222].tipp')).toBe('16');
    expect(body.get('tippabgabeFragenForms[223].tipp')).toBe('18');
    expect(body.get('tippabgabeFragenForms[224].tipp')).toBe('-1');
  });

  it('keeps an implicit first selection when appending one answer', async () => {
    const first = 'tippabgabeFragenForms[222].tipp';
    const { page, calls } = bonusPage(bonusForm().replace(select(first),
      `<select name="${first}"><option disabled value="-1">---</option><option value="81">FC Bayern München</option><option value="18">1. FC Heidenheim</option></select>`));
    await placeBonusBets(page, 'cape', ['Who will be relegated?=1. FC Heidenheim']);
    const body = fields(calls.find(c => c.method === 'POST'));
    expect(body.get(first)).toBe('81');
    expect(body.get('tippabgabeFragenForms[223].tipp')).toBe('18');
  });

  it.each([
    { submit: true, locked: false },
    { submit: false, locked: false },
    { submit: true, locked: true },
  ])('refuses partial rankings that would overwrite answers ($submit, locked=$locked)', async ({ submit, locked }) => {
    const html = bonusForm(['16', '18']);
    const { page, calls } = bonusPage(locked ? html.replace(
      '<select name="tippabgabeFragenForms[222].tipp"', '<select disabled name="tippabgabeFragenForms[222].tipp"') : html);
    await expect(placeBonusBets(page, 'cape', [
      'Who will be relegated?=Holstein Kiel', 'Who will be relegated?=Borussia Dortmund',
    ], submit)).rejects.toThrow(/empty.*slot/i);
    expect(calls.map(call => call.method)).toEqual(['GET']);
  });

  it.each([
    ['question', bonusForm().replace('Who will be relegated?', 'Who will be champion?')],
    ['option', bonusForm().replace('Borussia Dortmund', 'FC Bayern München')],
  ])('refuses an ambiguous bonus %s before posting', async (_label, html) => {
    const { page, calls } = bonusPage(html);
    await expect(placeBonusBets(page, 'cape', ['Who will be champion?=FC Bayern München'])).rejects.toThrow(/ambiguous/i);
    expect(calls.map(call => call.method)).toEqual(['GET']);
  });

  it('rejects a duplicate team on a ranking question', async () => {
    const { page } = bonusPage();
    await expect(
      placeBonusBets(page, 'cape', [
        'Who will be relegated?=FC St. Pauli',
        'Who will be relegated?=FC St. Pauli',
      ]),
    ).rejects.toThrow(/Duplicate answer "FC St. Pauli"/);
  });

  it('does not look up the question by the answer text', async () => {
    const { page, calls } = bonusPage();
    await expect(
      placeBonusBets(page, 'cape', ['Who will be champion?=FC Bayern München'], false),
    ).resolves.toEqual([{ question: 'Who will be champion?', answer: 'FC Bayern München' }]);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
});

describe('selectOption with Kicktipp-style names', () => {
  it('updates each bracketed name, not only the first select', async () => {
    const { fetchImpl, calls } = mockFetch((req) =>
      req.method === 'GET'
        ? htmlPage(`<form method="post" action="/c/form">
            ${select('tippabgabeFragenForms[222].tipp')}
            ${select('tippabgabeFragenForms[223].tipp')}
            ${select('tippabgabeFragenForms[224].tipp')}
            <button type="submit" name="submitbutton" value="save">save</button>
          </form>`)
        : htmlPage('saved'),
    );
    const page = new Page(new CookieJar(), fetchImpl);
    await page.goto(`${BASE}/c/form`);
    await page.selectOption('select[name="tippabgabeFragenForms[222].tipp"]', '16');
    await page.selectOption('select[name="tippabgabeFragenForms[223].tipp"]', '18');
    await page.selectOption('select[name="tippabgabeFragenForms[224].tipp"]', '15');
    await page.click('button[name="submitbutton"]');

    const body = fields(calls[calls.length - 1]);
    expect(body.get('tippabgabeFragenForms[222].tipp')).toBe('16');
    expect(body.get('tippabgabeFragenForms[223].tipp')).toBe('18');
    expect(body.get('tippabgabeFragenForms[224].tipp')).toBe('15');
  });
});
