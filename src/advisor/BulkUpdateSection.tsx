import type { User } from 'firebase/auth';
import { useEffect, useRef, useState } from 'react';
import { ImportError } from '../ai/aiError';
import { importOptionsOf } from '../import/draft';
import { idToken, photoConfig } from '../images/config';
import type { Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { saveRecipe, saveRecipeRatings } from '../recipes/api';
import { BulkUpdatePanel, type BulkPanelDeps } from './BulkUpdatePanel';
import { requestBulk } from './bulkRequest';

/**
 * "עדכון כל המתכונים" wired to the Worker (POST /ai/bulk, owner only, checked there) and to Firestore. The
 * advisor page lazy-loads this file, so none of it is in the initial download. Content changes are a normal
 * save of the whole recipe (version + 1, the stored profile unchanged inside it); profile changes are only
 * ever a ratings-only write (src/recipes/api.ts → saveRecipeRatings: the rules' budget).
 */
export default function BulkUpdateSection({ user, familyId, recipes, options, online }: { user: User; familyId: string; recipes: readonly Recipe[]; options: OptionLists; online: boolean }) {
  // The option lists as they are when a batch is sent (they can change while the panel is open).
  const lists = useRef(options);
  useEffect(() => {
    lists.current = options;
  });
  const [deps] = useState<BulkPanelDeps>(() => ({
    call: (batch, instruction, signal) => {
      if (!photoConfig) return Promise.reject(new ImportError('ai_unavailable', 503, 'no worker'));
      return requestBulk({ workerUrl: photoConfig.workerUrl, getToken: idToken, signal }, { familyId, instruction, options: importOptionsOf(lists.current), recipes: batch });
    },
    writeContent: (r, content) => saveRecipe(user, familyId, r, content, r.version),
    writeProfile: (r, profile, base) => saveRecipeRatings(user, familyId, r, { profile }, base),
  }));
  return <BulkUpdatePanel familyId={familyId} recipes={recipes} options={options} online={online} deps={deps} />;
}
