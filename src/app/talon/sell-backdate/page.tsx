import { requirePerm } from "@/lib/auth";
import { sellBackdateDays } from "@/lib/talon-settings";
import { SellBackdateForm } from "../talon-forms";

/** Зарсныг нөхөх хязгаар: «Зарсныг нөхөж бүртгэх» эрхтэй ажилтан хэдэн хоног хойш зарсан огноо сонгож болох */
export default async function TalonSellBackdatePage() {
  const me = await requirePerm("talon.sell_backdate_limit", "/talon");
  const days = await sellBackdateDays(me.organization_id);
  return (
    <div className="max-w-xl">
      <SellBackdateForm days={days || null} />
    </div>
  );
}
