export const fieldCls = "h-14 w-full rounded-xl border-2 border-input bg-card px-4 text-xl outline-none focus:border-primary";

/**
 * نسخ نص إلى الحافظة بصدق (كونان): يرجع true فقط إن نُسخ فعلاً.
 * navigator.clipboard قد تغيب (سياق غير آمن/WebView) فكانت السلسلة
 * الاختيارية تنجح بصمت ويُعلن «تم النسخ» دون نسخ. البديل execCommand
 * عند غيابها، والفشل الصريح عند غياب الاثنين.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // نسقط إلى البديل أدناه.
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
