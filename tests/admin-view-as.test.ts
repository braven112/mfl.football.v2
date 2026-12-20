import { describe, expect, it } from 'vitest';
import { resolveViewAsUser } from '../src/utils/league-admin';
import { getLeagueBySlug } from '../src/config/leagues';
import type { AuthUser } from '../src/utils/auth';

const archies = getLeagueBySlug('archies')!;
const theleagueId = getLeagueBySlug('theleague')!.id;
const ids = ['0001', '0002', '0099'];
const admin: AuthUser = { id: 'a', name: 'braven112', franchiseId: '0001', leagueId: theleagueId, role: 'owner' };
const owner: AuthUser = { id: 'b', name: 'someone', franchiseId: '0005', leagueId: theleagueId, role: 'commissioner' };

describe('resolveViewAsUser', () => {
  it('lets a platform admin render as one of the league\'s owners', () => {
    const r = resolveViewAsUser(admin, archies, ids, '2');
    expect(r.viewingAs).toBe('0002');
    expect(r.user).toMatchObject({ leagueId: archies.id, franchiseId: '0002', role: 'owner', name: 'braven112' });
  });

  it('ignores the param for anyone else, even a commissioner', () => {
    expect(resolveViewAsUser(owner, archies, ids, '0002')).toEqual({ user: owner, viewingAs: null });
    expect(resolveViewAsUser(null, archies, ids, '0002')).toEqual({ user: null, viewingAs: null });
  });

  it('refuses a franchise the league does not have', () => {
    expect(resolveViewAsUser(admin, archies, ids, '0500')).toEqual({ user: admin, viewingAs: null });
    expect(resolveViewAsUser(admin, archies, ids, '')).toEqual({ user: admin, viewingAs: null });
  });
});
