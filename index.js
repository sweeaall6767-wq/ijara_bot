// Ijara-Check: Telegram bot + Mini App serveri (Express + Telegraf)
// Faqat BOT_TOKEN kerak. Qolgan hammasi avtomatik.
const express = require("express");
const { Telegraf, Markup } = require("telegraf");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const TOKEN = (process.env.BOT_TOKEN || "").trim();
if (!TOKEN) { console.error("BOT_TOKEN topilmadi. Uni hosting Secrets / Environment variables ga qo'shing."); process.exit(1); }
const PORT = process.env.PORT || 3000;

// Sayt manzili: hosting o'zi beradigan https manzildan avtomatik olinadi (WEBAPP_URL bo'lsa, o'sha ishlatiladi)
const host = process.env.WEBAPP_URL || process.env.RENDER_EXTERNAL_URL || process.env.RAILWAY_PUBLIC_DOMAIN
  || (process.env.REPLIT_DOMAINS || "").split(",")[0] || process.env.REPLIT_DEV_DOMAIN || "";
const WEBAPP_URL = host ? (host.startsWith("http") ? host : "https://" + host).replace(/\/$/, "") : "";

// ---- Ma'lumotlar (data.json) ----
const DB = path.join(__dirname, "data.json");
let listings = [];
let admins = (process.env.ADMIN_IDS || "").split(",").map(s => Number(s.trim())).filter(Boolean);
try {
  const d = JSON.parse(fs.readFileSync(DB, "utf8"));
  listings = d.listings || [];
  admins = [...new Set([...admins, ...(d.admins || [])])];
} catch {}
const save = () => { try { fs.writeFileSync(DB, JSON.stringify({ listings, admins })); } catch (e) { console.error("Saqlashda xato:", e.message); } };
const isAdmin = id => admins.includes(id);
const ADMIN_KEY = TOKEN.slice(-6); // /admin buyrug'i uchun maxfiy kod (faqat token egasi biladi)

// ---- Telegram initData tekshiruvi ----
function authUser(initData) {
  if (!initData) return null;
  const p = new URLSearchParams(initData);
  const hash = p.get("hash"); p.delete("hash");
  const str = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(TOKEN).digest();
  const calc = crypto.createHmac("sha256", secret).update(str).digest("hex");
  if (!hash || hash.length !== calc.length || !crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) return null;
  if (Date.now() / 1000 - Number(p.get("auth_date") || 0) > 86400) return null;
  try { return JSON.parse(p.get("user")); } catch { return null; }
}

function mutate(u, id, action) {
  const l = listings.find(x => x.id === id);
  if (!l) return false;
  if (action === "verify" && isAdmin(u.id)) l.verified = true;
  else if (action === "del" && (isAdmin(u.id) || l.tgId === u.id)) listings = listings.filter(x => x !== l);
  else return false;
  save();
  return true;
}

// ---- Bot ----
const bot = new Telegraf(TOKEN);
bot.start(ctx => ctx.reply(
  "Assalomu alaykum! 🏠 Ijara-Check: Toshkentda maklersiz va tekshirilgan uylar.\nPastdagi tugma orqali ilovani oching.",
  WEBAPP_URL ? Markup.inlineKeyboard([Markup.button.webApp("🏠 Ijara-Check ni ochish", WEBAPP_URL)]) : undefined));
bot.command("id", ctx => ctx.reply(`Sizning Telegram ID: ${ctx.from.id}`));
const fails = {};
bot.command("admin", ctx => {
  if (isAdmin(ctx.from.id)) return ctx.reply("Siz allaqachon adminsiz ✅");
  const arg = ctx.message.text.split(/\s+/)[1] || "";
  ctx.deleteMessage().catch(() => {});
  if ((fails[ctx.from.id] || 0) >= 5) return ctx.reply("Juda ko'p xato urinish.");
  if (arg !== ADMIN_KEY) { fails[ctx.from.id] = (fails[ctx.from.id] || 0) + 1; return ctx.reply("Kod noto'g'ri. Format: /admin <tokeningizning oxirgi 6 belgisi>"); }
  admins.push(ctx.from.id); save();
  ctx.reply("Siz admin bo'ldingiz ✅ Endi yangi e'lonlar shu yerga keladi, ilovada esa admin panel ochiladi.");
});
bot.action(/^(ok|del):(\d+)$/, async ctx => {
  if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery("Ruxsat yo'q");
  const verify = ctx.match[1] === "ok";
  const done = mutate(ctx.from, Number(ctx.match[2]), verify ? "verify" : "del");
  await ctx.answerCbQuery(done ? "Bajarildi" : "E'lon topilmadi");
  if (done) await ctx.editMessageText(ctx.callbackQuery.message.text + (verify ? "\n\n✅ Tasdiqlandi" : "\n\n🗑 O'chirildi")).catch(() => {});
});
function notifyAdmins(l) {
  const text = `🆕 Yangi e'lon\n${l.title}\n${l.district} · $${l.price} · ${l.rooms} xona\nEgasi: ${l.owner}${l.tg ? " @" + l.tg : ""}${l.phone ? "\nTel: " + l.phone : ""}`;
  const kb = Markup.inlineKeyboard([[Markup.button.callback("✅ Tasdiqlash", `ok:${l.id}`), Markup.button.callback("🗑 O'chirish", `del:${l.id}`)]]);
  admins.forEach(id => bot.telegram.sendMessage(id, text, kb).catch(() => {}));
}

// ---- Server ----
const app = express();
app.use(express.json({ limit: "20kb" }));
app.get("/", (_, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/api/listings", (_, res) => res.json(listings.map(({ tgId, ...l }) => l)));
const auth = (req, res) => { const u = authUser(req.body && req.body.initData); if (!u) res.status(401).json({ error: "auth" }); return u; };
app.post("/api/me", (req, res) => { const u = auth(req, res); if (u) res.json({ id: u.id, name: u.first_name, admin: isAdmin(u.id) }); });
app.post("/api/listings", (req, res) => {
  const u = auth(req, res); if (!u) return;
  const b = req.body, price = Number(b.price), rooms = Number(b.rooms);
  if (!b.title || !(price >= 50 && price <= 5000) || !(rooms >= 1 && rooms <= 10)) return res.status(400).json({ error: "data" });
  const l = {
    id: Date.now(), title: String(b.title).slice(0, 60), district: String(b.district || "").slice(0, 30),
    addr: "Yangi e'lon", price, rooms, area: "—", floor: "—",
    img: /^https:\/\//.test(b.img || "") ? String(b.img).slice(0, 500) : "",
    phone: String(b.phone || "").slice(0, 20), tg: u.username || "", tgId: u.id, owner: u.first_name, verified: false
  };
  listings.unshift(l); save(); notifyAdmins(l);
  const { tgId, ...pub } = l;
  res.json(pub);
});
app.post("/api/listings/:id/:action", (req, res) => {
  const u = auth(req, res); if (!u) return;
  res.json({ ok: mutate(u, Number(req.params.id), req.params.action) });
});

app.listen(PORT, () => {
  console.log("Server ishga tushdi, port:", PORT);
  console.log("Mini App manzili:", WEBAPP_URL || "(topilmadi, WEBAPP_URL ni qo'lda kiriting)");
  console.log(`Admin bo'lish uchun botga yozing: /admin ${ADMIN_KEY}`);
});
bot.launch().catch(e => console.error("Bot xatosi:", e.message));
if (WEBAPP_URL) bot.telegram.setChatMenuButton({ menuButton: { type: "web_app", text: "Ijara-Check", web_app: { url: WEBAPP_URL } } }).catch(() => {});
// Render bepul rejasida uxlab qolmasligi uchun o'z-o'ziga har 10 daqiqada so'rov yuboradi
if (process.env.RENDER_EXTERNAL_URL) setInterval(() => fetch(WEBAPP_URL + "/").catch(() => {}), 10 * 60 * 1000);
process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
