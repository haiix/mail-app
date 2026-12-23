export async function updateBadge(
  unread: number,
  target: Partial<Pick<Navigator, "setAppBadge" | "clearAppBadge">> = navigator,
) {
  try {
    if (unread > 0) await target.setAppBadge?.(unread);
    else await target.clearAppBadge?.();
  } catch {
    // バッジの権限がない場合もメール操作は続ける。
  }
}
