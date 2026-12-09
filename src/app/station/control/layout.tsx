import { AppShell } from "@/components/app-shell";
import { controlContext } from "./data";

/** ШТС хяналт: бүх станцын ээлжийн тайлан, талоны тайлан нэг дор (тусдаа цэс) */
export default async function ControlLayout({ children }: { children: React.ReactNode }) {
  const { emp } = await controlContext();
  return (
    <AppShell
      me={emp}
      app="station"
      title="⛽ ШТС хяналт"
      items={[
        { href: "/station/control", label: "Ээлжийн тайлан", icon: "chart", exact: true },
        { href: "/station/control/talons", label: "Талоны тайлан", icon: "ticket" },
        { href: "/station", label: "Станцууд", icon: "fuel", exact: true },
      ]}
    >
      {children}
    </AppShell>
  );
}
