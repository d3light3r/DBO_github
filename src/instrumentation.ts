/**
 * Сервер асахад нэг удаа: ААНБ автомат илгээлтийг минут тутам шалгах таймер.
 * Цаг болсон эсэхийг /api/aanb/auto шийднэ (тохиргоо → ААНБ илгээлт → Автомат илгээлт).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const g = globalThis as { __aanbTimer?: ReturnType<typeof setInterval> };
  if (g.__aanbTimer) return;
  const token = process.env.AANB_INTERNAL_TOKEN || crypto.randomUUID();
  process.env.AANB_INTERNAL_TOKEN = token;
  const tick = () => {
    const port = process.env.PORT;
    if (!port) return; // сервер сонсож эхлээгүй
    fetch(`http://127.0.0.1:${port}/api/aanb/auto`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" }).catch(() => {});
  };
  g.__aanbTimer = setInterval(tick, 60_000);
  setTimeout(tick, 15_000);
}
