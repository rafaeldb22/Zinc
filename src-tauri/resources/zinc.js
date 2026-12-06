// Zinc: extensión de Spicetify. Cuenta a Zinc qué suena y obedece pausa, siguiente y anterior.
// Solo habla con 127.0.0.1 y con el token que Zinc escribió aquí al instalarla.
(function zinc() {
  if (!(window.Spicetify && Spicetify.Player && Spicetify.Player.data)) { setTimeout(zinc, 500); return; }
  const URL = "http://127.0.0.1:__ZINC_PORT__/state", TOKEN = "__ZINC_TOKEN__";
  async function tick() {
    try {
      const it = Spicetify.Player.data.item || {};
      const body = {
        title: it.name || "", artist: (it.artists || []).map((a) => a.name).join(", "),
        playing: !!Spicetify.Player.isPlaying(),
      };
      const r = await fetch(URL, { method: "POST", headers: { "content-type": "application/json", "x-zinc-token": TOKEN }, body: JSON.stringify(body) });
      const { cmd } = await r.json();
      if (cmd === "playpause") Spicetify.Player.togglePlay();
      else if (cmd === "next") Spicetify.Player.next();
      else if (cmd === "previous") Spicetify.Player.back();
    } catch (_) { /* Zinc cerrado: se reintenta */ }
  }
  setInterval(tick, 2000);
})();
