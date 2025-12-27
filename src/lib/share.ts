"use client";

export async function shareText({
  title,
  text,
}: {
  title: string;
  text: string;
}) {
  if (typeof navigator === "undefined") return false;

  const payload = { title, text };

  const nav = navigator as Navigator & {
    share?: (data: ShareData) => Promise<void>;
    clipboard?: Clipboard;
  };

  if (typeof nav.share === "function") {
    try {
      await nav.share(payload);
      return true;
    } catch {
      return false;
    }
  }

  if (typeof nav.clipboard?.writeText === "function") {
    try {
      await nav.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
    return true;
  } catch {
    return false;
  }
}
