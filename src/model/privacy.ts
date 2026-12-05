// Personal data never goes to the AI (PLAN.md §5: on Gemini's free tier Google may use the content).
// Shared by the client and the Worker; the Worker is the guarantee, the client strips too.

export const EMAIL_PLACEHOLDER = '[מייל הוסר]';
export const PHONE_PLACEHOLDER = '[טלפון הוסר]';

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;
// A run of digits with phone punctuation that holds 9–15 digits (Israeli 05x/0x numbers, +972,
// international). Quantities ("200 גרם", "1/2", "180-200") have far fewer digits.
const PHONE_CANDIDATE = /(?:\+|\(|\b00)?\d[\d\s().\-–]{6,22}\d/g;

function digitCount(s: string): number {
  let n = 0;
  for (const c of s) if (c >= '0' && c <= '9') n++;
  return n;
}

/** Replaces email addresses and phone numbers with neutral placeholders. */
export function stripPersonalData(text: string): string {
  return text.replace(EMAIL, EMAIL_PLACEHOLDER).replace(PHONE_CANDIDATE, (m) => {
    const digits = digitCount(m);
    if (digits < 9 || digits > 15) return m;
    // Times and ranges like "10:00-12:30" never reach here (":" is not phone punctuation).
    return PHONE_PLACEHOLDER;
  });
}
