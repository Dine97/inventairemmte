// Page offscreen : reçoit les demandes du service de l'extension et lit MMTE / GUCE sans fenêtre (voir lecture.js)
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.target !== "offscreen") return; // les messages de l'application vont au service de l'extension
  const B = self.BCL;
  if (msg.fn) {
    const f = B[msg.fn];
    (f ? f(...(msg.args || [])) : Promise.resolve({ etat: "erreur", message: "Lecture inconnue." }))
      .then((r) => reply(r), (e) => reply({ etat: "erreur", message: String((e && e.message) || e).slice(0, 200) }));
    return true;
  }
  (msg.op === "status" ? (msg.site === "mmte" ? B.mmteStatus() : B.guceStatus()) : msg.site === "mmte" ? B.mmteSearch(msg.chassis) : B.guceSearch(msg.chassis))
    .then((r) => reply(r), (e) => reply({ etat: "erreur", message: String((e && e.message) || e).slice(0, 200) }));
  return true;
});
