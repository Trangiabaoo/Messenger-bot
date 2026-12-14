const fca = require("ws3-fca");
const login = typeof fca === "function" ? fca : (fca.login || fca.default);
const express = require("express");

const app = express();
app.get("/", (_, res) => res.send("ok"));
app.listen(process.env.PORT || 3000);

process.on("unhandledRejection", e => console.error("loi:", e));
process.on("uncaughtException", e => console.error("loi:", e));

const raw = JSON.parse(process.env.APPSTATE);
const appState = raw.map(c => ({ ...c, key: c.key || c.name }));

const settings = {}, warns = {}, games = {}, adminCache = {}, last = {};
const cfg = t => (settings[t] = settings[t] || { antilink: true, antiout: false, badwords: [] });
const rand = n => Math.floor(Math.random() * n);
const pick = a => a[rand(a.length)];
const onoff = s => (s === "on" ? true : s === "off" ? false : null);
const ADMIN_CMDS = ["kick", "add", "rename", "nick", "warn", "resetwarn", "antilink", "antiout", "badword"];
const BALL = ["Chắc chắn rồi!", "Có vẻ là có.", "Khó nói lắm.", "Hỏi lại sau nhé.", "Đừng hy vọng quá.", "Không đâu.", "Chắc chắn là không."];
const HELP =
  "📖 LỆNH CHO MỌI NGƯỜI\n" +
  "/dice: tung xúc xắc\n" +
  "/coin: tung đồng xu\n" +
  "/rps keo|bua|bao: oẳn tù tì với bot\n" +
  "/8ball <câu hỏi>: quả cầu tiên tri\n" +
  "/guess: đoán số 1-100, ai đoán trúng thắng\n" +
  "/pick a | b | c: bot chọn giúp\n" +
  "/info: thông tin box\n\n" +
  "🛡 LỆNH QUẢN TRỊ VIÊN\n" +
  "/kick @tên\n/add <ID>\n/rename <tên mới>\n/nick @tên <biệt danh>\n" +
  "/warn @tên, /resetwarn @tên\n/antilink on|off\n/antiout on|off\n" +
  "/badword add|del|list <từ>";

login({ appState }, (err, api) => {
  if (err) return console.error(err);
  api.setOptions({ listenEvents: true });
  const botID = api.getCurrentUserID();
  console.log("Bot da dang nhap");

  const say = (body, tid, mid) => api.sendMessage(body, String(tid), () => {}, mid);

  const getAdmins = (tid, cb) => {
    const c = adminCache[tid];
    if (c && Date.now() - c.t < 60000) return cb(c.ids, c.info);
    api.getThreadInfo(tid, (er, info) => {
      if (er) { console.error("getThreadInfo loi:", er); return cb(null); }
      const ids = info.adminIDs.map(a => a.id);
      adminCache[tid] = { ids, info, t: Date.now() };
      cb(ids, info);
    });
  };

  const warn = (tid, uid, why) => {
    const k = tid + "_" + uid;
    warns[k] = (warns[k] || 0) + 1;
    if (warns[k] >= 3) {
      warns[k] = 0;
      say("Vi phạm 3/3 (" + why + "), bị kick!", tid);
      api.removeUserFromGroup(uid, tid, () => {});
    } else {
      say("⚠️ Cảnh báo " + warns[k] + "/3: " + why, tid);
    }
  };

  api.listenMqtt((err, e) => {
    if (err) return console.error(err);
    const tid = e.threadID;

    if (e.type === "event") {
      if (e.logMessageType === "log:subscribe") {
        const added = (e.logMessageData.addedParticipants || []).filter(p => p.userFbId != botID);
        if (added.length) {
          const names = added.map(p => p.fullName);
          api.sendMessage({
            body: "Chào mừng " + names.join(", ") + " vào box! Gõ /help để xem lệnh.",
            mentions: added.map(p => ({ tag: p.fullName, id: p.userFbId }))
          }, tid);
        }
      }
      if (e.logMessageType === "log:unsubscribe" && cfg(tid).antiout) {
        const left = e.logMessageData.leftParticipantFbId;
        if (left && left != botID && e.author == left) {
          api.addUserToGroup(left, tid, er => er && say("Không add lại được người vừa rời box.", tid));
        }
      }
      return;
    }

    if (e.type !== "message" || !e.body || e.senderID == botID) return;
    const text = e.body.trim();
    const mid = e.messageID;

    if (!text.startsWith("/")) {
      const g = games[tid];
      if (g && /^\d{1,4}$/.test(text)) {
        const n = +text;
        g.tries++;
        if (n === g.target) {
          delete games[tid];
          api.getUserInfo(e.senderID, (er, u) => {
            const name = (u && u[e.senderID] && u[e.senderID].name) || "Bạn";
            api.sendMessage({
              body: "🎉 " + name + " đoán đúng số " + n + "! (" + g.tries + " lượt đoán)",
              mentions: [{ tag: name, id: e.senderID }]
            }, tid);
          });
        } else {
          say(n < g.target ? "📈 Số cần tìm LỚN hơn " + n : "📉 Số cần tìm NHỎ hơn " + n, tid, mid);
        }
        return;
      }
      const s = cfg(tid);
      const bad = s.antilink && /(https?:\/\/|www\.)/i.test(text) ? "gửi link"
        : s.badwords.some(w => text.toLowerCase().includes(w)) ? "dùng từ cấm" : null;
      if (bad) getAdmins(tid, ids => { if (ids && !ids.includes(e.senderID)) warn(tid, e.senderID, bad); });
      return;
    }

    if (Date.now() - (last[tid] || 0) < 1200) return;
    last[tid] = Date.now();
    const [cmd, ...args] = text.slice(1).split(/\s+/);
    const c = cmd.toLowerCase();
    const ids = Object.keys(e.mentions || {});

    if (ADMIN_CMDS.includes(c)) {
      return getAdmins(tid, admins => {
        if (!admins) return say("Không lấy được thông tin box, thử lại sau.", tid, mid);
        if (!admins.includes(e.senderID)) return say("🚫 Lệnh này chỉ dành cho quản trị viên.", tid, mid);
        const s = cfg(tid);
        switch (c) {
          case "kick": {
            if (!admins.includes(botID)) return say("Bot chưa là quản trị viên box nên không kick được.", tid, mid);
            const t = ids.filter(id => id != botID && !admins.includes(id));
            if (!t.length) return say("Dùng: /kick @tên (không kick được quản trị viên)", tid, mid);
            return t.forEach(id => api.removeUserFromGroup(id, tid, er => er && say("Kick thất bại.", tid)));
          }
          case "add": {
            if (!/^\d+$/.test(args[0] || "")) return say("Dùng: /add <ID Facebook>", tid, mid);
            return api.addUserToGroup(args[0], tid, er => say(er ? "Không add được." : "✅ Đã add.", tid));
          }
          case "rename": {
            const n = args.join(" ");
            if (!n) return say("Dùng: /rename <tên mới>", tid, mid);
            return api.setTitle(n, tid, er => er && say("Đổi tên thất bại.", tid));
          }
          case "nick": {
            let rest = text.slice(5).trim();
            Object.values(e.mentions || {}).forEach(n => { rest = rest.replace(n, "").replace(n.replace(/^@/, ""), ""); });
            rest = rest.replace(/@/g, "").trim();
            if (!ids.length || !rest) return say("Dùng: /nick @tên biệt-danh-mới", tid, mid);
            return api.changeNickname(rest, tid, ids[0], er => er && say("Đổi biệt danh thất bại.", tid));
          }
          case "warn": {
            const t = ids.filter(id => id != botID && !admins.includes(id));
            if (!t.length) return say("Dùng: /warn @tên", tid, mid);
            return t.forEach(id => warn(tid, id, "quản trị viên cảnh cáo"));
          }
          case "resetwarn": {
            ids.forEach(id => delete warns[tid + "_" + id]);
            return say("✅ Đã xóa cảnh cáo.", tid, mid);
          }
          case "antilink": {
            const v = onoff(args[0]);
            if (v === null) return say("Dùng: /antilink on|off", tid, mid);
            s.antilink = v;
            return say("Chống link: " + (v ? "BẬT" : "TẮT"), tid, mid);
          }
          case "antiout": {
            const v = onoff(args[0]);
            if (v === null) return say("Dùng: /antiout on|off", tid, mid);
            s.antiout = v;
            return say("Chống rời box: " + (v ? "BẬT" : "TẮT"), tid, mid);
          }
          case "badword": {
            const w = args.slice(1).join(" ").toLowerCase();
            if (args[0] === "list") return say("Từ cấm: " + (s.badwords.join(", ") || "(trống)"), tid, mid);
            if (args[0] === "add" && w) { s.badwords.push(w); return say("✅ Đã thêm từ cấm.", tid, mid); }
            if (args[0] === "del" && w) { s.badwords = s.badwords.filter(x => x !== w); return say("✅ Đã xóa từ cấm.", tid, mid); }
            return say("Dùng: /badword add|del|list <từ>", tid, mid);
          }
        }
      });
    }

    switch (c) {
      case "help": case "menu":
        return say(HELP, tid, mid);
      case "dice":
        return say("🎲 Bạn tung được: " + (1 + rand(6)), tid, mid);
      case "coin":
        return say("🪙 " + pick(["Sấp", "Ngửa"]), tid, mid);
      case "rps": {
        const map = { keo: 0, "kéo": 0, bua: 1, "búa": 1, bao: 2 };
        const u = map[(args[0] || "").toLowerCase()];
        if (u === undefined) return say("Dùng: /rps keo|bua|bao", tid, mid);
        const b = rand(3), names = ["Kéo", "Búa", "Bao"];
        const r = (u - b + 3) % 3;
        return say("Bạn: " + names[u] + " | Bot: " + names[b] + "\n" + (r === 0 ? "🤝 Hòa!" : r === 1 ? "🎉 Bạn thắng!" : "😎 Bot thắng!"), tid, mid);
      }
      case "8ball":
        if (!args.length) return say("Dùng: /8ball <câu hỏi>", tid, mid);
        return say("🔮 " + pick(BALL), tid, mid);
      case "guess":
        games[tid] = { target: 1 + rand(100), tries: 0 };
        return say("🎯 Mình đã chọn một số từ 1 đến 100. Ai đoán trúng thì thắng, cứ gõ số vào box!", tid, mid);
      case "pick": {
        const opts = args.join(" ").split("|").map(x => x.trim()).filter(Boolean);
        if (opts.length < 2) return say("Dùng: /pick a | b | c", tid, mid);
        return say("👉 Mình chọn: " + pick(opts), tid, mid);
      }
      case "info":
        return getAdmins(tid, (admins, info) => {
          if (!admins) return say("Không lấy được thông tin box.", tid, mid);
          const s = cfg(tid);
          say("📦 " + (info.threadName || "(box không tên)") + "\nThành viên: " + info.participantIDs.length +
            "\nQuản trị viên: " + admins.length + "\nChống link: " + (s.antilink ? "bật" : "tắt") +
            "\nChống rời box: " + (s.antiout ? "bật" : "tắt"), tid, mid);
        });
    }
  });
});
