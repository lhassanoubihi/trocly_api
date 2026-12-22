import { jest } from '@jest/globals';
import { ListingsService } from './listings.service';
import { ListingStatus } from './listing.entity';

function createQueryBuilder(result: any[] = []) {
  const andWhereCalls: Array<{ condition: any; params?: any }> = [];
  const params: Record<string, any> = {};

  const qb: any = {
    leftJoinAndSelect: jest.fn(() => qb),
    where: jest.fn(() => qb),
    andWhere: jest.fn((condition: any, conditionParams?: any) => {
      andWhereCalls.push({ condition, params: conditionParams });
      Object.assign(params, conditionParams ?? {});
      return qb;
    }),
    orderBy: jest.fn(() => qb),
    skip: jest.fn(() => qb),
    take: jest.fn(() => qb),
    getManyAndCount: jest.fn(async () => [result, result.length]),
  };

  return { qb, andWhereCalls, params };
}

function createService(result: any[] = []) {
  const query = createQueryBuilder(result);
  const listingRepo: any = {
    createQueryBuilder: jest.fn(() => query.qb),
  };
  const service = new ListingsService(
    listingRepo,
    {} as any,
    {} as any,
    {} as any,
  );
  return { service, ...query };
}

describe('ListingsService.getListings — Phase 2 attribute filters', () => {
  it('passes gender, size, campus and recent24h filters to the query builder', async () => {
    const { service, andWhereCalls, params } = createService([
      { id: 'listing-1', title: 'Robe femme', user: { id: 'owner-1' } },
    ]);

    const before = Date.now();
    const result = await service.getListings(
      {
        gender: ' Femme ',
        size: ' m ',
        campusOnly: true,
        recent24hOnly: true,
        status: ListingStatus.ACTIVE,
      },
      { page: 1, limit: 20 },
    );
    const after = Date.now();

    expect(result.total).toBe(1);
    expect(result.listings[0].id).toBe('listing-1');

    const conditions = andWhereCalls.map((call) => String(call.condition));
    expect(
      conditions.some((condition) =>
        condition.includes("l.attributes->>'gender'"),
      ),
    ).toBe(true);
    expect(
      conditions.some((condition) =>
        condition.includes("l.attributes->>'size'"),
      ),
    ).toBe(true);
    expect(
      conditions.some((condition) =>
        condition.includes("l.attributes->>'campus'"),
      ),
    ).toBe(true);
    expect(
      conditions.some((condition) => condition.includes('l.createdAt >=')),
    ).toBe(true);

    expect(params.genderFilter).toBe('femme');
    expect(params.genderTitleFilter).toBe('%femme%');
    expect(params.sizeFilter).toBe('M');
    expect(params.campusPattern).toContain('ensam');
    expect(params.campusPattern).toContain('campus');

    const twentyFourHoursMs = 24 * 60 * 60 * 1000;
    expect(params.recentSince).toBeInstanceOf(Date);
    expect(params.recentSince.getTime()).toBeGreaterThanOrEqual(
      before - twentyFourHoursMs - 5,
    );
    expect(params.recentSince.getTime()).toBeLessThanOrEqual(
      after - twentyFourHoursMs + 5,
    );
  });

  it('does not add attribute conditions when the new filters are absent', async () => {
    const { service, qb } = createService([]);

    await service.getListings(
      { status: ListingStatus.ACTIVE },
      { page: 1, limit: 20 },
    );

    expect(qb.andWhere).not.toHaveBeenCalled();
  });
});
