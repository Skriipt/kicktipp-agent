import { describe, it, expect } from 'vitest';
import {
  parseBetArg,
  matchFixture,
  EditableMatch,
} from '../src/helpers/parse-bet-arg.js';

describe('parseBetArg', () => {
  it('parses valid bet arg', () => {
    const r = parseBetArg('FC Bayern München vs Borussia Dortmund=2:1');
    expect(r).toEqual({
      home: 'FC Bayern München',
      away: 'Borussia Dortmund',
      h: 2,
      g: 1,
    });
  });

  it('parses 0:0', () => {
    const r = parseBetArg('Leipzig vs Leverkusen=0:0');
    expect(r).toEqual({
      home: 'Leipzig',
      away: 'Leverkusen',
      h: 0,
      g: 0,
    });
  });

  it.each([
    'Bayern - Dortmund=2:1', 'Bayern vs Dortmund 2:1', 'Bayern vs Dortmund=abc',
    'Bayern vs Dortmund=2.5:1', 'Bayern vs Dortmund=2:1x', 'Bayern vs Dortmund=0x10:0',
    'Bayern vs Dortmund=1:9007199254740993',
  ])('rejects malformed or inexact input %s', arg => {
    expect(() => parseBetArg(arg)).toThrow(/Invalid/);
  });

  it('rejects negative goal values', () => {
    expect(() => parseBetArg('Bayern vs Dortmund=-1:0')).toThrow('negative');
    expect(() => parseBetArg('Bayern vs Dortmund=0:-2')).toThrow('negative');
  });
});

describe('matchFixture', () => {
  const editable: EditableMatch[] = [
    {
      home: 'FC Bayern München',
      away: 'Borussia Dortmund',
      heimName: 'heim1',
      gastName: 'gast1',
    },
    {
      home: 'RB Leipzig',
      away: 'Bayer 04 Leverkusen',
      heimName: 'heim2',
      gastName: 'gast2',
    },
  ];

  it('finds one exact fixture ignoring case and refuses ambiguous matches', () => {
    const { home, away } = editable[0];
    expect(matchFixture(home.toLowerCase(), away, editable)).toBe(editable[0]);
    const other = { home, away, heimName: 'heim3', gastName: 'gast3' };
    expect(() => matchFixture(home, away, [...editable, other])).toThrow(/ambiguous/i);
  });

  it('exits on not found', () => {
    expect(() => matchFixture('Unknown', 'Dortmund', editable)).toThrow();
  });
});
