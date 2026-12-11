import { requireStationPage } from "@/lib/station-access";
import { AanbRecentShifts } from "@/components/aanb-recent-shifts";

/** ШТС апп → ААНБ илгээлт: энэ станцын сүүлийн 3 ээлжид бичсэн савны хэмжилт ба ААНБ руу илгээсэн төлөв */
export default async function StationAanbPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { station } = await requireStationPage(id);
  return (
    <div className="max-w-3xl space-y-4">
      <AanbRecentShifts stations={[station]} />
      <p className="px-1 text-xs text-gray-500">
        Савны хэмжилтийг ээлж хаахад бичнэ. ААНБ руу админ «Одоо илгээх» дарахад, эсвэл автомат илгээлт тохируулсан бол тэр цагт илгээгдэнэ. ААНБ 7 хоногоос хуучин хэмжилтийг хүлээж авахгүй.
      </p>
    </div>
  );
}
