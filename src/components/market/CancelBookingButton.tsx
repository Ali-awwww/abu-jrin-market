import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

/**
 * زر إلغاء حجز مع تأكيد (F4 — v1.5.13): نقرة واحدة كانت تلغي حجزاً
 * مؤكداً بلا رجعة — الآن يظهر حوار تأكيد بنفس نمط حذف المنتج
 * (my-shop.tsx: DeleteProductButton) قبل أي تنفيذ. زر الرفض مسمّى
 * «تراجع» لا «إلغاء»: كلمة «إلغاء» هي الفعل نفسه فتسمية الرفض بها
 * تربك القارئ (هل يلغي الحجز أم يلغي الحوار؟).
 * الإلغاء نفسه idempotent: تحديث status إلى 'cancelled' (UPDATE لا
 * INSERT) — نقرة تأكيد مزدوجة تكتب القيمة نفسها مرتين بلا صف مكرر
 * ولا أثر ثانٍ، والحوار يُغلق بعد النقرة الأولى أصلاً.
 */
export function CancelBookingButton({
  onConfirm,
  productName,
  qty,
  unit,
  pickupTime,
  audience = "buyer",
}: {
  onConfirm: () => void;
  productName: string;
  qty: number;
  unit: string;
  pickupTime: string;
  // نص حسب الدور (كونان 2026-12-21): المالك لا يقرأ نص المشتري.
  audience?: "buyer" | "owner";
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button size="sm" variant="outline">
          إلغاء الحجز
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>هل أنت متأكد من إلغاء هذا الحجز؟</AlertDialogTitle>
          <AlertDialogDescription>
            سيُلغى حجز «{productName}» ({qty} {unit} — الاستلام: {pickupTime}).{" "}
            {audience === "owner"
              ? "سيرى المشتري هذا الحجز ملغياً في حجوزاته."
              : "يمكنك إعادة الحجز لاحقاً بحجز جديد يحتاج تأكيد المالك مجدداً."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>تراجع</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>إلغاء الحجز</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
