import type { User } from 'firebase/auth';
import { useCallback } from 'react';
import { ImportError } from '../import/api';
import { idToken, photoConfig } from '../images/config';
import type { OptionItem } from '../model/options';
import type { Recipe } from '../model/recipe';
import { saveRecipeRatings } from './api';
import { BackfillCard } from './BackfillCard';
import { requestProfile, runProfileRecompute } from './profileRecompute';

/**
 * The home page's "חישוב מדדים לכל המתכונים", wired to the Worker and to Firestore: each recipe is rated
 * with POST /ai/profile and saved as a ratings-only write on its newest copy. For editors and owners only
 * (the page decides); nothing at all without the Worker.
 */
export function BackfillSection({ user, familyId, recipes, units, online }: { user: User; familyId: string; recipes: readonly Recipe[]; units: readonly OptionItem[]; online: boolean }) {
  const rate = useCallback(
    (recipe: Recipe, latest: () => Recipe) =>
      runProfileRecompute(
        {
          call: (req) => (photoConfig ? requestProfile({ workerUrl: photoConfig.workerUrl, getToken: idToken }, req) : Promise.reject(new ImportError('ai_unavailable', 503, 'no worker'))),
          latest,
          save: (r, profile) => saveRecipeRatings(user, familyId, r, { profile }, r.version),
        },
        familyId,
        recipe,
        units,
      ),
    [user, familyId, units],
  );
  if (!photoConfig) return null;
  return <BackfillCard recipes={recipes} online={online} rate={rate} />;
}
