const fca = require("ws3-fca");
const login = typeof fca === "function" ? fca : (fca.login || fca.default);
const express = require("express");

const app = express();
app.get("/", (_, res) => res.send("ok"));
app.listen(process.env.PORT || 3000);

const raw = JSON.parse(process.env.APPSTATE);
const appState = raw.map(c => ({ ...c, key: c.key || c.name }));
const warns = {};

login({ appState }, (err, api) => {
  if (err) return console.error(err);
  const botID = api.getCurrentUserID();
  console.log("Bot da dang nhap");

  api.listenMqtt((err, e) => {
    if (err) return console.error(err);

    if (e.type === "event" && e.logMessageType === "log:subscribe") {
      return api.sendMessage("Chao mung ban vao box!", e.threadID);
    }
    if (e.type !== "message" || !e.body) return;

    const text = e.body.trim();
    const tid = e.threadID;
    if (text === "/ping") return api.sendMessage("pong", tid);

    api.getThreadInfo(tid, (err, info) => {
      if (err) return;
      const isAdmin = info.adminIDs.some(a => a.id == e.senderID);

      if (text.startsWith("/kick") && isAdmin) {
        Object.keys(e.mentions || {}).forEach(id => {
          if (id != botID) api.removeUserFromGroup(id, tid);
        });
        return;
      }
      if (!isAdmin && e.senderID != botID && /https?:\/\//i.test(text)) {
        const k = tid + e.senderID;
        warns[k] = (warns[k] || 0) + 1;
        if (warns[k] >= 3) {
          api.removeUserFromGroup(e.senderID, tid);
          warns[k] = 0;
        } else {
          api.sendMessage("Canh cao " + warns[k] + "/3", tid);
        }
      }
    });
  });
});
