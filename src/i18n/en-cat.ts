import type { ptCat } from './pt-cat';

export const enCat: Record<keyof typeof ptCat, string> = {
  'cat.parent': 'Inside',
  'cat.parentNone': 'None (it is a main category)',
  'cat.parentLocked': 'It has subcategories, so it cannot go inside another category.',
  'cat.addSub': 'Add subcategory',
  'cat.newSub': 'New subcategory',
  'cat.newSubOf': 'New subcategory of {name}',
  'cat.subsOf': 'Subcategories of {name}',
  'cat.onlyParent': 'Just {name}',
  'cat.deleteSubsOne': 'Its subcategory is deleted too.',
  'cat.deleteSubsMany': 'Its {n} subcategories are deleted too.',
  'cat.err.parent': 'This category cannot go there.',
  'cat.iconLabel': 'Icon',
  'cat.iconPick': 'Tap an emoji or type another one',
  'cat.iconType': 'Other emoji',
  'cat.iconAuto': 'suggested from the name',
  'form.newSubcategory': '+ New subcategory',
  'x.subcategory': 'Subcategory',
  'x.catParent': 'Main category',
  'common.clear': 'Clear text',
};
