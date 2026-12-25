// Web Push while the tab is closed. Shows WHO, never what (PRD 5.12).
self.addEventListener("push", (event) => {
  let n = {};
  try {
    n = event.data.json();
  } catch {
    return;
  }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((tabs) => {
      if (tabs.some((t) => t.visibilityState === "visible")) return; // the open tab shows it itself
      return self.registration.showNotification(String(n.title || "New message"), {
        body: String(n.body || ""),
        tag: `${n.kind}:${n.chatId}`,
        icon: "/icon.svg",
        requireInteraction: n.kind === "call",
        data: { chatId: n.chatId },
      });
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const chatId = event.notification.data && event.notification.data.chatId;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((tabs) => {
      if (tabs[0]) {
        tabs[0].postMessage({ openChat: chatId });
        return tabs[0].focus();
      }
      return self.clients.openWindow("/");
    }),
  );
});
