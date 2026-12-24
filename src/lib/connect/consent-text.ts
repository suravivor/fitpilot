// The consent sheet for sending meal photos to a connected assistant — the wording Raviv approved (draft 2,
// 2026-12-24), with the connection's own name in place of "אודיה". Shown before the FIRST photo to a connection
// (and every time, unless the user chose "always"). Keep this text and the tests in sync.
export function photoConsent(assistant: string) {
  const who = assistant.trim() || "העוזרת";
  return {
    title: `לשלוח תמונות ארוחה גם ל${who}?`,
    body: [
      `כשתצלמו ארוחה ב-FitPilot, אפשר לשלוח את התמונה גם לעוזרת שלכם (${who}) כדי שתבדוק אותה ותציע ערכים. ההצעה חוזרת ל-FitPilot ונשמרת רק אחרי שתאשרו אותה.`,
      `מה נשלח: התמונה עצמה (מוקטנת), התאריך, הארוחה, והתשובות שלכם לשאלות "אישי או למרכז השולחן" ו"כמה אכלתם". שום נתון אחר לא נשלח מעבר למה שהעוזרת כבר רואה בהרשאות שלה.`,
      `לאן זה הולך: לשירות של העוזרת (Instinct), לפי מדיניות הפרטיות שלו. FitPilot לא יכולה למחוק עותקים שנשמרו שם.`,
      `כדאי לצלם רק את האוכל, בלי אנשים ובלי מסמכים.`,
      `אפשר לבטל את ההסכמה בכל רגע בהגדרות ← עוזרות AI. הביטול חל מעכשיו והלאה, ולא מוחק תמונות שכבר נשלחו.`,
    ],
    once: "כן, לשלוח את התמונה הזו",
    always: "לשלוח תמיד (אפשר לשנות בהגדרות)",
    no: "לא, רק ב-FitPilot",
  };
}
