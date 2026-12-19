"use client";
import { useEffect, useState } from "react";
import { greetingText } from "@/lib/greeting";

/**
 * The server renders the greeting in the profile's time zone; on the device it is recomputed from the device's
 * own clock (the user may be travelling), and again if the page stays open across a day-part boundary.
 */
export default function Greeting({ initial, name, lang }: { initial: string; name: string | null; lang: "he" | "en" }) {
  const [text, setText] = useState(initial);
  useEffect(() => {
    const update = () => {
      const d = new Date();
      setText(greetingText(d.getHours() * 60 + d.getMinutes(), name, lang));
    };
    update();
    const id = setInterval(update, 60_000);
    return () => clearInterval(id);
  }, [name, lang]);
  return <span data-testid="greeting" suppressHydrationWarning>{text}</span>;
}
