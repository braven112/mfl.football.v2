import { describe, expect, it } from 'vitest';
import { validateContractSubmission } from '../src/utils/contract-validation';

describe('validateContractSubmission', () => {
  it('allows team options outside the generic contract window', () => {
    const result = validateContractSubmission(
      '13522',
      2,
      3,
      '14867',
      '0001',
      {
        type: 'team-option',
        currentContractInfo: 'TO',
        now: new Date(2026, 7, 25, 12, 0, 0),
      },
    );

    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it('rejects team options once the player has reached Year 4', () => {
    const result = validateContractSubmission(
      '13522',
      1,
      2,
      '14867',
      '0001',
      {
        type: 'team-option',
        currentContractInfo: 'TO',
        now: new Date(2026, 7, 25, 12, 0, 0),
      },
    );

    expect(result.valid).toBe(false);
    expect(result.errors.some(error => error.message.includes('before the player begins Year 4'))).toBe(true);
  });

  it('rejects team options for non-TO contracts', () => {
    const result = validateContractSubmission(
      '13522',
      2,
      3,
      '14867',
      '0001',
      {
        type: 'team-option',
        currentContractInfo: '',
        now: new Date(2026, 7, 25, 12, 0, 0),
      },
    );

    expect(result.valid).toBe(false);
    expect(result.errors.some(error => error.message.includes('only available for TO contracts'))).toBe(true);
  });

  const addYears = (type: 'rookie-extension' | 'new-acquisition', from: number, to: number) =>
    validateContractSubmission('13522', from, to, '14867', '0001', {
      type,
      currentContractInfo: 'RC',
      now: new Date(2026, 5, 15, 12, 0, 0),
    }).valid;

  it('lets a rookie extension in Year 1 run 6 years (4 + 2), and nothing longer', () => {
    expect(addYears('rookie-extension', 4, 6)).toBe(true);
    expect(addYears('rookie-extension', 5, 7)).toBe(false);
  });

  it('keeps every other declaration at 5 years', () => {
    expect(addYears('new-acquisition', 1, 5)).toBe(true);
    expect(addYears('new-acquisition', 1, 6)).toBe(false);
  });
});
