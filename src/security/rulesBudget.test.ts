/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOOKUPS_LIMIT, analyzeFirestoreRules } from '../../scripts/check-security.mjs';

const rulesSource = readFileSync('firestore.rules', 'utf8');
const analysis = analyzeFirestoreRules(rulesSource);

const EXPECTED_HELPERS = [
  // Top-level helpers
  'signedIn',
  'verifiedEmail',
  'myEmail',
  'familyPath',
  'memberPath',
  'bookInvitePath',
  'quotaPath',
  'invitePath',
  'transferQuotaPath',
  'isMember',
  'myRole',
  'isOwner',
  'canEdit',
  'isCreator',
  'isText',
  'isId',
  'changedKeys',
  'optional',
  // Scoped helpers
  'quotaShape',
  'validBookInvite',
  'transferQuotaShape',
  'transferRecipeOk',
  'validRecipes',
  'validTransfer',
  'readsTransfer',
  'decidedNow',
  'addressedToMe',
  'validLegal',
  'validUser',
  'validName',
  'redeemsBookInvite',
  'validMember',
  'ownerBootstrap',
  'acceptsInvite',
  'validInvite',
  'recipeKeys',
  'nullableInt',
  'tagList',
  'itemsIn',
  'validGroups',
  'familyImage',
  'recipeCoverImage',
  'sharedCover',
  'validNutrition',
  'httpsUrl',
  'newSource',
  'shortId',
  'validLayout',
  'validRecipe',
  'validTrashState',
  'editsBook',
  'recipeDocPath',
  'canRemoveEntry',
  'newEntry',
  'validMade',
  'slotOk',
  'validPlanV1',
  'validPlanV2',
  'validPlan',
  'isMe',
  'isList',
  'canEditAfter',
  'listPath',
  'validItem',
  'seeding',
  'validList',
  'shoppingListPath',
];

const EXPECTED_ALLOW_PATHS = [
  '/databases/{database}/documents > /config/{docId}',
  '/databases/{database}/documents > /familyInviteQuota/{uid}',
  '/databases/{database}/documents > /familyInvites/{inviteId}',
  '/databases/{database}/documents > /recipeTransferQuota/{uid}',
  '/databases/{database}/documents > /recipeTransfers/{transferId}',
  '/databases/{database}/documents > /users/{uid}',
  '/databases/{database}/documents > /users/{uid} > /blockedSenders/{senderUid}',
  '/databases/{database}/documents > /{path=**}/members/{memberId}',
  '/databases/{database}/documents > /{path=**}/madeIt/{entryId}',
  '/databases/{database}/documents > /{path=**}/comments/{entryId}',
  '/databases/{database}/documents > /families/{f}',
  '/databases/{database}/documents > /families/{f} > /members/{uid}',
  '/databases/{database}/documents > /families/{f} > /invites/{inviteId}',
  '/databases/{database}/documents > /families/{f} > /recipes/{recipeId}',
  '/databases/{database}/documents > /families/{f} > /recipes/{recipeId} > /madeIt/{entryId}',
  '/databases/{database}/documents > /families/{f} > /recipes/{recipeId} > /comments/{entryId}',
  '/databases/{database}/documents > /families/{f} > /plans/{weekId}',
  '/databases/{database}/documents > /families/{f} > /favorites/{uid}',
  '/databases/{database}/documents > /families/{f} > /options/{listId}',
  '/databases/{database}/documents > /families/{f} > /options/{listId} > /items/{itemId}',
  '/databases/{database}/documents > /families/{f} > /shoppingLists/{listId}',
  '/databases/{database}/documents > /families/{f} > /shoppingLists/{listId} > /items/{itemId}',
];

describe('Firestore Rules static lookup budget', () => {
  it('verifies every expected helper function exists in firestore.rules', () => {
    const names = new Set(analysis.helpers.map((h) => h.name));
    for (const helper of EXPECTED_HELPERS) {
      expect(names.has(helper), `missing helper function: ${helper}`).toBe(true);
    }
    // `validItem` is defined separately in both options/items and shoppingLists/items.
    expect(analysis.helpers.filter((h) => h.name === 'validItem')).toHaveLength(2);
  });

  it('verifies every expected match block has allow rules parsed', () => {
    expect(analysis.allowRules.length).toBeGreaterThanOrEqual(70);
    const paths = new Set(analysis.allowRules.map((r) => r.matchPath));
    for (const expectedPath of EXPECTED_ALLOW_PATHS) {
      expect(paths.has(expectedPath), `missing allow rules for match path: ${expectedPath}`).toBe(true);
    }
  });

  it('keeps every allow rule at or below the 20-lookup Firestore transaction/batch limit', () => {
    expect(LOOKUPS_LIMIT).toBe(20);
    expect(analysis.violations).toEqual([]);
    for (const rule of analysis.allowRules) {
      expect(rule.lookups, `${rule.matchPath} (allow ${rule.methods} at line ${rule.line})`).toBeLessThanOrEqual(20);
    }
  });

  it('expands nested helper lookups accurately without counting map.get() property calls', () => {
    const findRule = (suffix: string, methods: string) =>
      analysis.allowRules.find((r) => r.matchPath.endsWith(suffix) && r.methods === methods);

    expect(findRule('/familyInvites/{inviteId}', 'create')?.lookups).toBe(6);
    expect(findRule('/recipeTransfers/{transferId}', 'create')?.lookups).toBe(7);
    expect(findRule('/families/{f} > /members/{uid}', 'delete')?.lookups).toBe(7);
    expect(findRule('/recipes/{recipeId} > /madeIt/{entryId}', 'delete')?.lookups).toBe(5);
    expect(findRule('/families/{f} > /recipes/{recipeId}', 'update')?.lookups).toBe(2);
  });

  it('ignores map.get() and flags rules exceeding 20 expanded lookups', () => {
    const synthetic = `
      rules_version = '2';
      service cloud.firestore {
        match /databases/{database}/documents {
          function fiveLookups(f) {
            return exists(/databases/$(database)/documents/a/1)
              && exists(/databases/$(database)/documents/a/2)
              && get(/databases/$(database)/documents/a/3).data.get('ok', false)
              && getAfter(/databases/$(database)/documents/a/4).data.ok == true
              && existsAfter(/databases/$(database)/documents/a/5);
          }
          match /test/{id} {
            allow get: if resource.data.get('public', false) == true;
            allow update: if fiveLookups(id) && fiveLookups(id) && fiveLookups(id) && fiveLookups(id) && exists(/databases/$(database)/documents/a/21);
          }
        }
      }
    `;
    const res = analyzeFirestoreRules(synthetic);
    expect(res.allowRules.find((r) => r.methods === 'get')?.lookups).toBe(0);
    expect(res.allowRules.find((r) => r.methods === 'update')?.lookups).toBe(21);
    expect(res.violations).toHaveLength(1);
  });
});
