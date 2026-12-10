"use client";

import { useEffect } from "react";
import { RANGE_COOKIE } from "@/lib/time";

/** Сонгосон огноог хөтөч хаагдах хүртэл санана — бусад ШТС тайлан энэ огноогоор нээгдэнэ */
export function RememberRange({ from, to }: { from: string; to: string }) {
  useEffect(() => {
    document.cookie = `${RANGE_COOKIE}=${from}_${to}; path=/; samesite=lax`;
  }, [from, to]);
  return null;
}
