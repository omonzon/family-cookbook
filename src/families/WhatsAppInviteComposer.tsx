import { Check, Copy, MessageCircle, Share2 } from 'lucide-react';
import { useState } from 'react';
import { Button, TextArea } from '../components/ui';

export function WhatsAppInviteComposer({
  text,
  onChange,
  onClose,
}: {
  text: string;
  onChange: (next: string) => void;
  onClose?: () => void;
}) {
  const [copied, setCopied] = useState(false);

  function openWhatsApp() {
    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  async function shareWithLogo() {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        const res = await fetch('/icons/icon-512.png');
        if (res.ok) {
          const blob = await res.blob();
          const file = new File([blob], 'family-cookbook-logo.png', { type: 'image/png' });
          if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file], text })) {
            await navigator.share({ files: [file], text, title: 'ספר המתכונים של המשפחה' });
            return;
          }
        }
        await navigator.share({ text, title: 'ספר המתכונים של המשפחה' });
        return;
      }
    } catch {
      // User cancelled or share failed: fall back to opening WhatsApp URL
    }
    openWhatsApp();
  }

  return (
    <div
      className="flex min-w-0 flex-col gap-4 rounded-2xl border border-accent bg-sunken p-4"
      data-testid="whatsapp-invite-box"
    >
      <div className="flex min-w-0 items-center gap-3">
        <img
          src="/icons/icon-192.png"
          alt="לוגו ספר המתכונים של המשפחה"
          className="size-14 shrink-0 rounded-2xl border border-line bg-surface p-1 shadow-sm"
        />
        <div className="min-w-0 flex-1">
          <p className="font-display text-lg font-bold text-ink">הזמנה משפחתית ל-WhatsApp</p>
          <p className="text-sm text-ink-muted">
            אפשר לערוך את נוסח ההזמנה לפני הפתיחה והשליחה ב-WhatsApp.
          </p>
        </div>
      </div>
      <TextArea
        label="נוסח ההזמנה (ניתן לעריכה)"
        name="whatsappInviteText"
        rows={9}
        value={text}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button type="button" variant="primary" onClick={openWhatsApp} data-testid="whatsapp-send-btn">
          <MessageCircle aria-hidden="true" className="size-5 shrink-0" />
          פתיחת WhatsApp ושליחה
        </Button>
        {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
          <Button type="button" onClick={() => void shareWithLogo()}>
            <Share2 aria-hidden="true" className="size-5 shrink-0" />
            שיתוף עם תמונת הלוגו
          </Button>
        )}
        <Button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(() => setCopied(true));
          }}
        >
          {copied ? <Check aria-hidden="true" className="size-5" /> : <Copy aria-hidden="true" className="size-5" />}
          {copied ? 'ההודעה הועתקה' : 'העתקת ההודעה'}
        </Button>
        {onClose && (
          <Button type="button" onClick={onClose}>
            סגירה
          </Button>
        )}
      </div>
    </div>
  );
}

export function CopyLink({ link, openInvite = false }: { link: string; openInvite?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-sm text-ink-muted">
        {openInvite
          ? 'שלחו את הקישור הפתוח הזה בוואטסאפ או במייל — כל בן או בת משפחה שייכנסו דרכו עם חשבון Google שלהם יוכלו להצטרף לספר בהרשאת צפייה בלבד.'
          : 'שלחו את הקישור הזה בוואטסאפ או במייל. הוא עובד רק עבור הכתובת שהוזמנה.'}
      </p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <code dir="ltr" className="min-w-0 flex-1 rounded-lg bg-sunken px-3 py-2 text-sm break-all" data-testid="invite-link">
          {link}
        </code>
        <Button
          onClick={() => {
            void navigator.clipboard?.writeText(link).then(() => setCopied(true));
          }}
        >
          {copied ? <Check aria-hidden="true" className="size-5" /> : <Copy aria-hidden="true" className="size-5" />}
          {copied ? 'הועתק' : 'העתקה'}
        </Button>
      </div>
    </div>
  );
}
