import type { User } from 'firebase/auth';

export function displayNameOf(user: Pick<User, 'displayName' | 'email' | 'providerData'>): string {
  const fromProvider = user.providerData?.find((p) => p?.displayName?.trim())?.displayName?.trim();
  return (user.displayName?.trim() || fromProvider || user.email?.split('@')[0] || '').slice(0, 80);
}

export function buildWhatsAppInviteMessage(familyName: string, role: 'editor' | 'viewer', link: string): string {
  const roleDesc =
    role === 'editor'
      ? 'להוסיף מתכונים אהובים, לערוך ולבשל יחד'
      : 'לצפות, לחפש ולבשל מתוך אוסף המתכונים שלנו';
  return [
    `📖✨ הזמנה לספר המתכונים המשפחתי — "${familyName}" ✨📖`,
    '',
    'משפחה יקרה,',
    'פתחנו בית חם ומשותף לכל המתכונים, הטעמים, הריחות והזיכרונות של המשפחה שלנו — מהסירים של שבת והעוגות של החגים ועד הסודות הקטנים שעוברים מדור לדור ❤️',
    '',
    `אני מזמין/ה אתכם להיכנס לספר, ${roleDesc}, ולהיות שותפים ביצירה המשפחתית המשותפת שלנו!`,
    '',
    'להצטרפות לספר שלנו (דרך כניסה לחשבון ה-Google שלכם) לחצו על הקישור:',
    link,
  ].join('\n');
}

