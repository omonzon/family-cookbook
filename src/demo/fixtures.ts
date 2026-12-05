import type { OptionItem, Recipe } from './types';

// IDs look like generated Firestore IDs on purpose: code must look items up by ID or systemKey.
export const UNITS: OptionItem[] = [
  { id: 'u_Q8f2LmZ0aT', label: 'גרם' },
  { id: 'u_kX93pWv1Rd', label: 'כוס' },
  { id: 'u_7hNc4Ye2Ub', label: 'כף' },
  { id: 'u_Pz60qJr8Ls', label: 'כפית' },
  { id: 'u_Bv1sT5mK9e', label: 'יחידות' },
  { id: 'u_Wd38nHa2Qx', label: 'tbsp' },
  { id: 'u_Ot7cRf4Yz1', label: 'קורט', systemKey: 'pinch' },
];

export const KASHRUT: OptionItem[] = [
  { id: 'k_m4Rt8Zq1Ny', label: 'בשרי', systemKey: 'meat' },
  { id: 'k_d9Lw2Xc6Pa', label: 'חלבי', systemKey: 'dairy' },
  { id: 'k_p3Vb7Hs0Ke', label: 'פרווה', systemKey: 'parve' },
];

export const COURSES: OptionItem[] = [
  { id: 'c_Ge5Tk1Nw8r', label: 'עוגות' },
  { id: 'c_Hy2Pq9Lm4s', label: 'מרקים' },
  { id: 'c_Zc6Rv3Jd7t', label: 'עיקריות' },
  { id: 'c_Uo8Wb0Fx2q', label: 'אחר', systemKey: 'other' },
];

const COVER_CAKE = { src: '/demo/yeast-cake.svg', alt: 'איור של עוגת שמרים קלועה על צלחת', width: 800, height: 600 };
const COVER_SOUP = { src: '/demo/soup.svg', alt: 'איור של סיר מרק עם ירקות', width: 800, height: 600 };

/** Normal recipe: niqqud, mixed Hebrew/English/numbers, fractions, an ingredient note. */
export const GRANDMA_CAKE: Recipe = {
  id: 'r_7fK2mQ9xLp',
  title: 'עוּגַת שְׁמָרִים שֶׁל סָבְתָא רוּחָמָה',
  story:
    'סבתא רוחמה הייתה אופה את העוגה הזאת בכל יום שישי בבוקר, והבית כולו היה מתמלא בריח של שמרים וקינמון. את המתכון היא כתבה בכתב יד על גב של מעטפה ישנה מ-1974, ואנחנו שומרים אותו עד היום.',
  fromPerson: 'סבתא רוחמה',
  kashrutId: 'k_d9Lw2Xc6Pa',
  courseIds: ['c_Ge5Tk1Nw8r'],
  servings: 12,
  prepMin: 40,
  cookMin: 35,
  cover: COVER_CAKE,
  ingredientGroups: [
    {
      id: 'g_Ab3Cd4Ef5G',
      title: 'לבצק',
      items: [
        { id: 'i_1aQ2wS3eD4', qty: 500, unitId: 'u_Q8f2LmZ0aT', name: 'קמח לבן', note: 'מנופה' },
        { id: 'i_5rF6tG7yH8', qty: 1.5, unitId: 'u_kX93pWv1Rd', name: 'חלב פושר' },
        { id: 'i_9uJ0iK1oL2', qty: 25, unitId: 'u_Q8f2LmZ0aT', name: 'שמרים טריים' },
        { id: 'i_3pZ4xC5vB6', qty: 0.5, unitId: 'u_kX93pWv1Rd', name: 'סוכר' },
        { id: 'i_7nM8qW9eR0', qty: 2, unitId: 'u_Bv1sT5mK9e', name: 'ביצים L' },
        { id: 'i_2tY3uI4oP5', qty: 2, unitId: 'u_Wd38nHa2Qx', name: 'Vanilla extract', note: 'או שקית סוכר וניל' },
        { id: 'i_6aS7dF8gH9', qty: null, unitId: 'u_Ot7cRf4Yz1', name: 'מלח' },
      ],
    },
    {
      id: 'g_Hi6Jk7Lm8N',
      title: 'למילוי',
      items: [
        { id: 'i_0jK1lZ2xC3', qty: 200, unitId: 'u_Q8f2LmZ0aT', name: 'חמאה רכה' },
        { id: 'i_4vB5nM6qW7', qty: 3, unitId: 'u_7hNc4Ye2Ub', name: 'קינמון' },
        { id: 'i_8eR9tY0uI1', qty: 0.75, unitId: 'u_kX93pWv1Rd', name: 'סוכר חום' },
      ],
    },
  ],
  steps: [
    { id: 's_Qa1Ws2Ed3R', text: 'מערבבים את השמרים עם החלב הפושר וכף סוכר, ומחכים 10 דקות עד שמופיע קצף.' },
    { id: 's_Tf4Gy5Hu6J', text: 'מוסיפים את הקמח, הביצים, ה-Vanilla והמלח, ולשים כ-8 דקות במיקסר עם וו לישה.' },
    { id: 's_Ik7Ol8Pz9X', text: 'מכסים ומתפיחים שעה וחצי, עד שהבצק מכפיל את נפחו.' },
    { id: 's_Cv0Bn1Mq2W', text: 'מרדדים למלבן של 30×40 ס״מ, מורחים חמאה ומפזרים קינמון וסוכר חום.' },
    { id: 's_Er3Ty4Ui5O', text: 'מגלגלים, חותכים לאורך וקולעים. מעבירים לתבנית אינגליש קייק משומנת.' },
    { id: 's_Pa6Sd7Fg8H', text: 'אופים בתנור שחומם מראש ל-180°C במשך 35 דקות, עד שהעוגה שחומה.' },
  ],
};

/** Extreme recipe: very long title, a 60-char unbroken word, empty optional fields, no image. */
export const LONG_TITLE_RECIPE: Recipe = {
  id: 'r_Xy9Zw8Vu7T',
  title:
    'מרק עוף צלול של דודה שושנה עם קניידלך אווריריים, גזר מתוק, סלרי, שורש פטרוזיליה, קישואים ושמיר טרי, כפי שהוגש בליל הסדר הראשון בבית הישן ברחוב הנביאים בירושלים, בגרסה המקורית מ-1962 ובתוספת הערות של כל הנכדים',
  story: '',
  fromPerson: '',
  kashrutId: 'k_m4Rt8Zq1Ny',
  courseIds: ['c_Hy2Pq9Lm4s', 'c_Uo8Wb0Fx2q'],
  servings: null,
  prepMin: 30,
  cookMin: null,
  cover: null,
  ingredientGroups: [
    {
      id: 'g_Op9Qr0St1U',
      title: '',
      items: [
        { id: 'i_2iO3pA4sD5', qty: 1, unitId: 'u_Bv1sT5mK9e', name: 'עוף שלם (כ-1.8 ק״ג)' },
        { id: 'i_6fG7hJ8kL9', qty: 3, unitId: 'u_Bv1sT5mK9e', name: 'גזרים' },
        {
          id: 'i_0zX1cV2bN3',
          qty: null,
          unitId: null,
          name: 'https://example.com/grandma/recipes/chicken-soup-original-scan-1962-page-1',
          note: 'הקישור לסריקה המקורית',
        },
      ],
    },
  ],
  steps: [{ id: 's_Jk9Lz0Xc1V', text: 'מבשלים על אש קטנה שלוש שעות לפחות.' }],
};

export const SOUP: Recipe = {
  ...LONG_TITLE_RECIPE,
  id: 'r_Mn4Bv5Cx6Z',
  title: 'מרק ירקות כתום לחורף',
  story: 'מרק פשוט שמחמם, עם בטטה, דלעת וגזר.',
  fromPerson: 'אמא',
  kashrutId: 'k_p3Vb7Hs0Ke',
  courseIds: ['c_Hy2Pq9Lm4s'],
  servings: 6,
  cookMin: 45,
  cover: COVER_SOUP,
};

export const RECIPES: Recipe[] = [GRANDMA_CAKE, LONG_TITLE_RECIPE, SOUP];

export function findOption(list: OptionItem[], id: string | null): OptionItem | undefined {
  return id ? list.find((o) => o.id === id) : undefined;
}
