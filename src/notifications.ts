export async function notify(id: string, name: string) {
  if (!("Notification" in window) || Notification.permission !== "granted")
    return;
  const title = name + " に新着メールがあります";
  const options = { tag: "hako-" + id };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration?.active && registration.showNotification)
      await registration.showNotification(title, options);
    else new Notification(title, options);
  } catch {
    // モバイルでの非対応や権限の変更は一覧の更新に影響させない。
  }
}
