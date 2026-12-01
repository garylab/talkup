export default {
  fetch(request) {
    const url = new URL(request.url);
    // An installed service worker can only update from its original origin.
    if (url.pathname === "/sw.js") {
      return new Response(
        'self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));\n' +
        'self.addEventListener("activate", event => event.waitUntil(self.registration.unregister()));\n',
        { headers: { "Content-Type": "application/javascript", "Cache-Control": "no-store" } },
      );
    }
    url.protocol = "https:";
    url.host = "talkup.garymeng.com";
    return Response.redirect(url.href, 307);
  },
};
