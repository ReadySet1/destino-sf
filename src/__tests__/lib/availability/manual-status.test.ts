import { isCateringCategory } from '@/lib/availability/manual-status';

describe('isCateringCategory', () => {
  it.each(['CATERING', 'CATERING- APPETIZERS', 'catering-buffet', '  Catering-Lunch '])(
    'treats %s as catering',
    name => expect(isCateringCategory(name)).toBe(true)
  );

  it.each(['ALFAJORES', 'Empanadas', 'Catering Gifts', 'NOT CATERING-', ''])(
    'does not treat %s as catering',
    name => expect(isCateringCategory(name)).toBe(false)
  );
});
