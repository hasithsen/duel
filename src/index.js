import { Lobby } from "./lobby.js";
import { GameRoom } from "./room.js";

export { Lobby, GameRoom };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/ws/lobby") return bind(env.LOBBY, "global", request);
    if (url.pathname.startsWith("/ws/room/")) {
      const roomId = decodeURIComponent(url.pathname.slice("/ws/room/".length).split("/")[0]);
      if (!/^[\w-]{8,80}$/.test(roomId)) return new Response("bad room", { status: 400 });
      return bind(env.ROOMS, roomId, request);
    }
    if (url.pathname === "/health") {
      return Response.json({ ok: true, game: "knockout" });
    }
    return env.ASSETS.fetch(request);
  },
};

function bind(namespace, name, request) {
  const id = namespace.idFromName(name);
  return namespace.get(id).fetch(request);
}
